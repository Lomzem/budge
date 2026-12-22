import type { Infer } from 'convex/values';

import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { historyElsewhere, isStartingBalanceConfirmed } from '../accounts/model';
import { requireCutoverDate } from '../cutover/model';
import { applyBankChange, applyBankRemoval, syncedBankRow } from '../imports/bankChanges';
import { applyBankRows, type IncomingRow, planBankRows, requireBankRow } from '../imports/model';
import { ImportedPayees } from '../payees/model';
import { publicError } from '../shared/errors';
import { holdBankRow, updateBankRow } from '../transactions/ledger';
import { LEASE_MS, MAX_SYNC_ROWS, type syncRemoval, type syncRow } from './sync';
import { failureOfPlaidCode } from './syncFailure';

export const MAX_BANK_CONNECTIONS = 20;

export async function atConnectionLimit(ctx: QueryCtx) {
	const held = await ctx.db.query('bankConnections').take(MAX_BANK_CONNECTIONS);
	return held.length >= MAX_BANK_CONNECTIONS;
}

export const CONNECTION_LIMIT_REACHED = `Budge holds at most ${String(MAX_BANK_CONNECTIONS)} Bank Connections. Remove one first.`;

export const MAX_FED_ACCOUNTS = 50;

export async function bankAccountsOf(
	ctx: QueryCtx,
	connectionId: Id<'bankConnections'>,
	cutoverDate: string | null
) {
	const inState = (state: 'mapped' | 'ignored') =>
		ctx.db
			.query('connectionAccounts')
			.withIndex('by_connectionId_state', (q) =>
				q.eq('connectionId', connectionId).eq('state', state)
			)
			.take(MAX_FED_ACCOUNTS);
	const linked = [...(await inState('mapped')), ...(await inState('ignored'))];
	const feeds: {
		connectionAccountId: Id<'connectionAccounts'>;
		accountId: Id<'accounts'>;
		name: string;
		bankName: string | null;
		mask: string | null;
		startingBalanceConfirmed: boolean;
		historyIn: { accountId: Id<'accounts'>; name: string } | null;
	}[] = [];
	const ignored: {
		connectionAccountId: Id<'connectionAccounts'>;
		name: string | null;
		mask: string | null;
	}[] = [];
	for (const row of linked) {
		if (row.state === 'ignored') {
			ignored.push({
				connectionAccountId: row._id,
				name: row.name ?? null,
				mask: row.mask ?? null
			});
		}
		if (row.state !== 'mapped') continue;
		const account = await ctx.db.get('accounts', row.accountId);
		if (account !== null) {
			feeds.push({
				connectionAccountId: row._id,
				accountId: account._id,
				name: account.name,
				bankName: row.name ?? null,
				mask: row.mask ?? null,
				startingBalanceConfirmed: isStartingBalanceConfirmed(row, cutoverDate),
				historyIn: await historyElsewhere(ctx, row)
			});
		}
	}
	return { feeds, ignored };
}

export async function flagBankItem(
	ctx: MutationCtx,
	{ itemId, code }: { itemId: string; code: string }
) {
	const failure = failureOfPlaidCode(code);
	if (failure.status !== 'needsAttention') return null;
	const connection = await ctx.db
		.query('bankConnections')
		.withIndex('by_itemId', (q) => q.eq('provider.itemId', itemId))
		.first();
	if (connection === null) return null;
	await ctx.db.patch('bankConnections', connection._id, {
		status: 'needsAttention',
		attentionNotices: (connection.attentionNotices ?? 0) + 1,
		lastError: { at: Date.now(), message: failure.message, reason: failure.reason }
	});
	return null;
}

export async function recordBankConsent(
	ctx: MutationCtx,
	{
		connectionId,
		consentExpiresAt,
		checkedByLease
	}: {
		connectionId: Id<'bankConnections'>;
		consentExpiresAt: number | null;
		checkedByLease: number;
	}
) {
	const connection = await ctx.db.get('bankConnections', connectionId);
	if (connection === null) return null;
	if (checkedByLease <= (connection.consentCheckedByLease ?? -Infinity)) return null;
	await ctx.db.patch('bankConnections', connectionId, {
		consentExpiresAt: consentExpiresAt ?? undefined,
		consentCheckedByLease: checkedByLease
	});
	return null;
}

export async function takeSyncLease(
	ctx: MutationCtx,
	{
		connectionId,
		resume,
		resumeFrom,
		discover
	}: {
		connectionId: Id<'bankConnections'>;
		resume: boolean;
		resumeFrom?: number | undefined;
		discover: boolean;
	}
) {
	const connection = await ctx.db.get('bankConnections', connectionId);
	if (connection === null) return { kind: 'missing' as const };
	const now = Date.now();
	const accountsCheckRequestedAt = discover
		? await requestAccountsCheck(ctx, connection)
		: (connection.accountsCheckRequestedAt ?? null);
	if ((connection.syncLeaseUntil ?? 0) > now) {
		await ctx.db.patch('bankConnections', connectionId, { syncRequestedDuringLease: true });
		return { kind: 'busy' as const };
	}
	const { provider } = connection;
	if (provider.kind !== 'plaid') return { kind: 'noToken' as const };
	const attentionNotices = connection.attentionNotices ?? 0;
	const authorized = resume || resumeFrom === attentionNotices;
	if (connection.status === 'needsAttention' && !authorized) return { kind: 'paused' as const };
	const cutoverDate = await requireCutoverDate(ctx);
	const lease = now + LEASE_MS;
	await ctx.db.patch('bankConnections', connectionId, {
		syncLeaseUntil: lease,
		syncRequestedDuringLease: undefined
	});
	return {
		kind: 'taken' as const,
		lease,
		itemId: provider.itemId,
		encryptedToken: provider.encryptedToken,
		cursor: provider.cursor ?? null,
		updateStart:
			provider.updateStart === undefined ? (provider.cursor ?? null) : provider.updateStart,
		cutoverDate,
		attentionNotices,
		accountsCheckRequestedAt
	};
}

export async function applySyncPage(
	ctx: MutationCtx,
	{
		connectionId,
		lease,
		fromCursor,
		nextCursor,
		hasMore,
		rows,
		modified,
		removed,
		release,
		attentionNotices
	}: {
		connectionId: Id<'bankConnections'>;
		lease: number;
		fromCursor: string | null;
		nextCursor: string;
		hasMore: boolean;
		rows: Infer<typeof syncRow>[];
		modified: Infer<typeof syncRow>[];
		removed: Infer<typeof syncRemoval>[];
		release: boolean;
		attentionNotices: number;
	}
) {
	const connection = await ctx.db.get('bankConnections', connectionId);
	if (
		connection?.provider.kind !== 'plaid' ||
		connection.syncLeaseUntil !== lease ||
		(connection.provider.cursor ?? null) !== fromCursor
	) {
		return { kind: 'stale' as const };
	}
	if (rows.length + modified.length + removed.length > MAX_SYNC_ROWS) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'limit_exceeded',
			field: 'bankRows',
			meta: { limit: MAX_SYNC_ROWS },
			message: `A sync batch holds at most ${String(MAX_SYNC_ROWS)} rows.`
		});
	}
	const cutoverDate = await requireCutoverDate(ctx);
	const payees = new ImportedPayees();
	const totals = await applyByBankAccount(
		ctx,
		connectionId,
		rowsByBankAccount(rows, cutoverDate),
		payees
	);
	const changes = await applyBankChanges(ctx, connectionId, modified, cutoverDate, payees);
	totals.added += changes.added;
	totals.matched += changes.matched;
	totals.held += changes.held;
	const removedCount = await applyBankRemovals(ctx, connectionId, removed);

	const now = Date.now();
	const nextLease = release ? undefined : now + LEASE_MS;
	const { updateStart, ...provider } = connection.provider;
	const updateStartUntilItsLastPage = hasMore
		? { updateStart: updateStart === undefined ? fromCursor : updateStart }
		: {};
	await ctx.db.patch('bankConnections', connectionId, {
		provider: { ...provider, cursor: nextCursor, ...updateStartUntilItsLastPage },
		syncLeaseUntil: nextLease,
		...(release ? finishedSync(connection, now, attentionNotices) : {})
	});
	if (release) await syncAgainIfRequested(ctx, connection);
	const accountsCheckRequestedAt =
		(await ctx.db.get('bankConnections', connectionId))?.accountsCheckRequestedAt ?? null;
	return {
		kind: 'applied' as const,
		lease: nextLease ?? null,
		...totals,
		updated: changes.updated,
		removed: removedCount,
		accountsCheckRequestedAt
	};
}

function finishedSync(
	connection: Doc<'bankConnections'>,
	now: number,
	attentionNoticesAtLease: number
) {
	const noNewNotice = (connection.attentionNotices ?? 0) === attentionNoticesAtLease;
	return {
		lastSyncedAt: now,
		...(noNewNotice ? { lastError: undefined, status: 'ok' as const } : {})
	};
}

function rowsByBankAccount(
	rows: Infer<typeof syncRow>[],
	cutoverDate: string
): Map<string, IncomingRow[]> {
	const byExternalId = new Map<string, IncomingRow[]>();
	for (const { externalAccountId, ...row } of rows) {
		const checked = requireBankRow(row, cutoverDate);
		byExternalId.set(externalAccountId, [...(byExternalId.get(externalAccountId) ?? []), checked]);
	}
	return byExternalId;
}

async function applyByBankAccount(
	ctx: MutationCtx,
	connectionId: Id<'bankConnections'>,
	byExternalId: Map<string, IncomingRow[]>,
	payees: ImportedPayees
) {
	const totals = { added: 0, matched: 0, held: 0 };
	for (const [externalId, accountRows] of byExternalId) {
		const target = await connectionAccountOf(ctx, connectionId, externalId);
		if (target.state !== 'mapped') {
			if (target.state === 'held') totals.held += await holdRows(ctx, target._id, accountRows);
			continue;
		}
		const plan = await planBankRows(ctx, target.accountId, 'plaid', accountRows);
		const counts = await applyBankRows(ctx, target.accountId, 'plaid', plan, payees, target._id);
		totals.added += counts.added;
		totals.matched += counts.matched;
	}
	return totals;
}

async function applyBankChanges(
	ctx: MutationCtx,
	connectionId: Id<'bankConnections'>,
	modified: Infer<typeof syncRow>[],
	cutoverDate: string,
	payees: ImportedPayees
) {
	const totals = { added: 0, matched: 0, held: 0, updated: 0 };
	for (const { externalAccountId, ...row } of modified) {
		const checked = requireBankRow(row, cutoverDate);
		const target = await connectionAccountOf(ctx, connectionId, externalAccountId);
		const unlinked = await changeUnlinkedRow(ctx, target._id, checked, payees);
		if (unlinked !== null) {
			if (unlinked) totals.updated++;
			continue;
		}
		if (target.state !== 'mapped') {
			if (target.state === 'held') totals.held += await holdRows(ctx, target._id, [checked]);
			continue;
		}
		const bankRow = await syncedBankRow(ctx, target.accountId, checked.sourceId);
		if (bankRow !== null) {
			if (await applyBankChange(ctx, bankRow, checked, payees)) totals.updated++;
			continue;
		}
		const plan = await planBankRows(ctx, target.accountId, 'plaid', [checked]);
		const counts = await applyBankRows(ctx, target.accountId, 'plaid', plan, payees, target._id);
		totals.added += counts.added;
		totals.matched += counts.matched;
	}
	return totals;
}

async function applyBankRemovals(
	ctx: MutationCtx,
	connectionId: Id<'bankConnections'>,
	removed: Infer<typeof syncRemoval>[]
) {
	let count = 0;
	for (const { externalAccountId, sourceId } of removed) {
		const target = await findConnectionAccount(ctx, connectionId, externalAccountId);
		if (target === null) continue;
		const held = await importOf(ctx, target._id, sourceId);
		if (held?.state === 'held') {
			await updateBankRow(ctx, held, { state: 'removed' });
			count++;
			continue;
		}
		if (target.state !== 'mapped') continue;
		const bankRow = await syncedBankRow(ctx, target.accountId, sourceId);
		if (bankRow !== null && (await applyBankRemoval(ctx, bankRow))) count++;
	}
	return count;
}

async function changeUnlinkedRow(
	ctx: MutationCtx,
	connectionAccountId: Id<'connectionAccounts'>,
	row: IncomingRow,
	payees: ImportedPayees
) {
	const held = await importOf(ctx, connectionAccountId, row.sourceId);
	if (held === null || held.transactionId !== undefined) return null;
	if (held.state !== 'held') {
		return await applyBankChange(ctx, held, row, payees);
	}
	if (
		held.date === row.date &&
		held.amount === row.amount &&
		held.bankText === row.bankText &&
		held.merchantName === row.merchantName
	)
		return false;
	await updateBankRow(ctx, held, {
		date: row.date,
		amount: row.amount,
		bankText: row.bankText,
		merchantName: row.merchantName
	});
	return true;
}

async function importOf(
	ctx: MutationCtx,
	connectionAccountId: Id<'connectionAccounts'>,
	sourceId: string | undefined
) {
	return await ctx.db
		.query('imports')
		.withIndex('by_connectionAccountId_sourceId', (q) =>
			q.eq('connectionAccountId', connectionAccountId).eq('sourceId', sourceId)
		)
		.first();
}

export async function syncAgainIfRequested(ctx: MutationCtx, connection: Doc<'bankConnections'>) {
	if (connection.syncRequestedDuringLease !== true) return;
	await ctx.db.patch('bankConnections', connection._id, { syncRequestedDuringLease: undefined });
	await ctx.scheduler.runAfter(0, internal.bank.functions.sync, { connectionId: connection._id });
}

export async function saveBankConnection(
	ctx: MutationCtx,
	{
		name,
		itemId,
		encryptedToken,
		accounts,
		accountsCheckRequestedAt
	}: {
		name: string;
		itemId: string;
		encryptedToken: string;
		accounts: { externalId: string; accountId: Id<'accounts'> }[];
		accountsCheckRequestedAt?: number | undefined;
	}
) {
	for (const { accountId } of accounts) {
		if ((await ctx.db.get('accounts', accountId)) === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
	}
	const existing = await ctx.db
		.query('bankConnections')
		.withIndex('by_itemId', (q) => q.eq('provider.itemId', itemId))
		.first();
	let connectionId: Id<'bankConnections'>;
	if (existing?.provider.kind === 'plaid') {
		connectionId = existing._id;
		await ctx.db.patch('bankConnections', connectionId, {
			name,
			status: 'ok',
			provider: { ...existing.provider, encryptedToken },
			...(accountsCheckRequestedAt === undefined ||
			(existing.accountsCheckRequestedAt ?? 0) >= accountsCheckRequestedAt
				? {}
				: { accountsCheckRequestedAt })
		});
	} else {
		if (await atConnectionLimit(ctx))
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'limit_exceeded',
				field: 'bankConnections',
				meta: { limit: MAX_BANK_CONNECTIONS },
				message: CONNECTION_LIMIT_REACHED
			});
		connectionId = await ctx.db.insert('bankConnections', {
			name,
			status: 'ok',
			provider: { kind: 'plaid', itemId, encryptedToken },
			...(accountsCheckRequestedAt === undefined ? {} : { accountsCheckRequestedAt })
		});
	}
	for (const { externalId, accountId } of accounts) {
		const known = await findConnectionAccount(ctx, connectionId, externalId);
		const mapped = { connectionId, externalId, state: 'mapped' as const, accountId };
		if (known === null) await ctx.db.insert('connectionAccounts', mapped);
		else {
			const { name, mask } = known;
			await ctx.db.replace('connectionAccounts', known._id, {
				...mapped,
				...(name === undefined ? {} : { name }),
				...(mask === undefined ? {} : { mask })
			});
		}
	}
	return connectionId;
}

export async function findConnectionAccount(
	ctx: MutationCtx,
	connectionId: Id<'bankConnections'>,
	externalId: string
) {
	return await ctx.db
		.query('connectionAccounts')
		.withIndex('by_connection_externalId', (q) =>
			q.eq('connectionId', connectionId).eq('externalId', externalId)
		)
		.unique();
}

async function holdRows(
	ctx: MutationCtx,
	connectionAccountId: Id<'connectionAccounts'>,
	rows: IncomingRow[]
) {
	let held = 0;
	for (const row of rows) {
		if ((await importOf(ctx, connectionAccountId, row.sourceId)) !== null) continue;
		await holdBankRow(ctx, {
			source: 'plaid',
			...(row.sourceId === undefined ? {} : { sourceId: row.sourceId }),
			connectionAccountId,
			date: row.date,
			amount: row.amount,
			bankText: row.bankText,
			...(row.merchantName === undefined ? {} : { merchantName: row.merchantName })
		});
		held++;
	}
	return held;
}

async function connectionAccountOf(
	ctx: MutationCtx,
	connectionId: Id<'bankConnections'>,
	externalId: string
) {
	const known = await findConnectionAccount(ctx, connectionId, externalId);
	if (known !== null) return known;
	const held = { connectionId, externalId, state: 'held' as const };
	const heldId = await ctx.db.insert('connectionAccounts', held);
	const connection = await ctx.db.get('bankConnections', connectionId);
	if (connection !== null) await requestAccountsCheck(ctx, connection);
	return { _id: heldId, ...held };
}

async function requestAccountsCheck(ctx: MutationCtx, connection: Doc<'bankConnections'>) {
	const pending = connection.accountsCheckRequestedAt;
	const newer = pending === undefined ? Date.now() : Math.max(Date.now(), pending + 1);
	await ctx.db.patch('bankConnections', connection._id, { accountsCheckRequestedAt: newer });
	return newer;
}
