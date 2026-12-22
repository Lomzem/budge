import { type Infer, v } from 'convex/values';
import { Effect } from 'effect';

import { isSyncOverdue, renewalDue } from '../../src/lib/features/bank/domain/freshness';
import { api, internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import {
	action,
	type ActionCtx,
	internalAction,
	internalMutation,
	internalQuery,
	mutation,
	type MutationCtx,
	query
} from '../_generated/server';
import {
	bankImports,
	bankImportsSince,
	bankSource,
	insertAccount,
	startingBalanceSource
} from '../accounts/model';
import { readCutoverDate, requireCutoverDate } from '../cutover/model';
import { publicError, type Refusal } from '../shared/errors';
import { requireOwner } from '../shared/owner';
import { accountKind, bankLastError } from '../shared/validators';
import { dropHeldBankRow } from '../transactions/ledger';
import {
	applySyncPage,
	atConnectionLimit,
	bankAccountsOf,
	CONNECTION_LIMIT_REACHED,
	flagBankItem,
	MAX_BANK_CONNECTIONS,
	MAX_FED_ACCOUNTS,
	recordBankConsent,
	saveBankConnection,
	syncAgainIfRequested,
	takeSyncLease
} from './connections';
import {
	feedsOf,
	HELD_BATCH,
	heldRows,
	mapTo,
	recordBankAccounts,
	requireHeld,
	setAside,
	settleHeld
} from './heldAccounts';
import { PlaidClient, type WebhookKey } from './plaidClient';
import { KEY_LOOKUP_INTERVAL_MS, KEY_TTL_MS, webhookKeyValidator } from './plaidWebhook';
import {
	bankSyncService,
	liveLayer,
	livePlaid,
	needsLogin,
	plaidWebhookUrl,
	requireBankSync,
	runEffect,
	syncUnavailable,
	toRefusal
} from './service';
import {
	applyArgs,
	applyResult,
	connectItem,
	failArgs,
	LEASE_MS,
	leaseResult,
	OWNER_CLIENT_USER_ID,
	reconnectLinkToken,
	recordAccountsArgs,
	removeItem,
	RETRY_DELAYS_MS,
	saveArgs,
	setupConnection,
	startingBalanceBasis as basis,
	suggestStartingBalance as suggest,
	syncConnection,
	syncedResult
} from './sync';

export const atLimit = internalQuery({
	args: {},
	returns: v.boolean(),
	handler: async (ctx) => await atConnectionLimit(ctx)
});

export const list = query({
	args: { now: v.number() },
	returns: v.array(
		v.object({
			_id: v.id('bankConnections'),
			name: v.string(),
			status: v.union(v.literal('ok'), v.literal('needsAttention')),
			lastSyncedAt: v.union(v.number(), v.null()),
			overdue: v.boolean(),
			consentEndsAt: v.union(v.number(), v.null()),
			lastError: v.union(bankLastError, v.null()),
			bankLogin: v.boolean(),
			feeds: v.array(
				v.object({
					connectionAccountId: v.id('connectionAccounts'),
					accountId: v.id('accounts'),
					name: v.string(),
					bankName: v.union(v.string(), v.null()),
					mask: v.union(v.string(), v.null()),
					startingBalanceConfirmed: v.boolean(),
					historyIn: v.union(v.object({ accountId: v.id('accounts'), name: v.string() }), v.null())
				})
			),
			ignored: v.array(
				v.object({
					connectionAccountId: v.id('connectionAccounts'),
					name: v.union(v.string(), v.null()),
					mask: v.union(v.string(), v.null())
				})
			)
		})
	),
	handler: async (ctx, { now }) => {
		await requireOwner(ctx);
		const connections = await ctx.db.query('bankConnections').take(MAX_BANK_CONNECTIONS);
		const cutoverDate = await readCutoverDate(ctx);
		return await Promise.all(
			connections.map(async (connection) => ({
				...(await bankAccountsOf(ctx, connection._id, cutoverDate)),
				_id: connection._id,
				name: connection.name,
				status: connection.status,
				lastSyncedAt: connection.lastSyncedAt ?? null,
				overdue: isSyncOverdue(connection.lastSyncedAt ?? null, now),
				consentEndsAt: renewalDue(connection.consentExpiresAt ?? null, now),
				lastError: connection.lastError ?? null,
				bankLogin: connection.provider.kind === 'plaid'
			}))
		);
	}
});

const ownerSyncResult = v.union(
	syncedResult,
	v.object({ kind: v.literal('busy') }),
	v.object({ kind: v.literal('noToken') })
);

export const needsReconnect = internalQuery({
	args: { connectionId: v.id('bankConnections') },
	returns: v.boolean(),
	handler: async (ctx, { connectionId }) =>
		(await ctx.db.get('bankConnections', connectionId))?.status === 'needsAttention'
});

export const syncNow = action({
	args: { connectionId: v.id('bankConnections') },
	returns: ownerSyncResult,
	handler: async (ctx, { connectionId }) => {
		await requireOwner(ctx);
		return await ownerSync(ctx, connectionId, { refresh: true });
	}
});

export const sync = internalAction({
	args: { connectionId: v.id('bankConnections') },
	returns: v.null(),
	handler: async (ctx, { connectionId }) => {
		if (!bankSyncService().available) return null;
		await Effect.runPromise(
			syncConnection(connectionId, { refresh: false }).pipe(
				Effect.ignore,
				Effect.provide(liveLayer(ctx))
			)
		);
		return null;
	}
});

const CONNECTIONS_SCHEDULED_PER_MUTATION = 20;

export const syncAll = internalMutation({
	args: { cursor: v.optional(v.union(v.string(), v.null())) },
	returns: v.null(),
	handler: async (ctx, { cursor }) => {
		const { page, isDone, continueCursor } = await ctx.db
			.query('bankConnections')
			.paginate({ numItems: CONNECTIONS_SCHEDULED_PER_MUTATION, cursor: cursor ?? null });
		for (const connection of page) {
			if (connection.provider.kind !== 'plaid') continue;
			await ctx.scheduler.runAfter(0, internal.bank.functions.sync, {
				connectionId: connection._id
			});
		}
		if (!isDone) {
			await ctx.scheduler.runAfter(0, internal.bank.functions.syncAll, {
				cursor: continueCursor
			});
		}
		return null;
	}
});

export const webhookTarget = internalQuery({
	args: { itemId: v.string() },
	returns: v.union(v.id('bankConnections'), v.null()),
	handler: async (ctx, { itemId }) => {
		const connection = await ctx.db
			.query('bankConnections')
			.withIndex('by_itemId', (q) => q.eq('provider.itemId', itemId))
			.first();
		return connection?.provider.kind === 'plaid' ? connection._id : null;
	}
});

export type WebhookKeyClaim = { kind: 'kept'; key: WebhookKey } | { kind: 'lookup' | 'limited' };

const EXPIRED_ROWS_CLEARED_PER_LOOKUP = 10;

export const claimWebhookKey = internalMutation({
	args: { kid: v.string(), itemId: v.string() },
	returns: v.union(
		v.object({ kind: v.literal('kept'), key: webhookKeyValidator }),
		v.object({ kind: v.union(v.literal('lookup'), v.literal('limited')) })
	),
	handler: async (ctx, { kid, itemId }): Promise<WebhookKeyClaim> => {
		const now = Date.now();
		const kept = await ctx.db
			.query('webhookKeys')
			.withIndex('by_kid', (q) => q.eq('kid', kid))
			.unique();
		if (kept?.key && kept.checkedAt > now - KEY_TTL_MS)
			return { kind: 'kept' as const, key: kept.key };
		const lastLookup = await ctx.db
			.query('webhookKeyLookups')
			.withIndex('by_itemId', (q) => q.eq('itemId', itemId))
			.unique();
		if (lastLookup !== null && lastLookup.lookedUpAt > now - KEY_LOOKUP_INTERVAL_MS)
			return { kind: 'limited' as const };
		if (lastLookup === null) await ctx.db.insert('webhookKeyLookups', { itemId, lookedUpAt: now });
		else await ctx.db.patch('webhookKeyLookups', lastLookup._id, { lookedUpAt: now });
		if (kept === null) await ctx.db.insert('webhookKeys', { kid, key: null, checkedAt: now });
		else await ctx.db.patch('webhookKeys', kept._id, { key: null, checkedAt: now });
		await clearExpiredWebhookKeyRows(ctx, now);
		return { kind: 'lookup' as const };
	}
});

async function clearExpiredWebhookKeyRows(ctx: MutationCtx, now: number) {
	const expiredKeys = await ctx.db
		.query('webhookKeys')
		.withIndex('by_checkedAt', (q) => q.lt('checkedAt', now - KEY_TTL_MS))
		.take(EXPIRED_ROWS_CLEARED_PER_LOOKUP);
	for (const row of expiredKeys) await ctx.db.delete('webhookKeys', row._id);
	const expiredLookups = await ctx.db
		.query('webhookKeyLookups')
		.withIndex('by_lookedUpAt', (q) => q.lt('lookedUpAt', now - KEY_LOOKUP_INTERVAL_MS))
		.take(EXPIRED_ROWS_CLEARED_PER_LOOKUP);
	for (const row of expiredLookups) await ctx.db.delete('webhookKeyLookups', row._id);
}

export const saveWebhookKey = internalMutation({
	args: { kid: v.string(), key: webhookKeyValidator },
	returns: v.null(),
	handler: async (ctx, { kid, key }) => {
		const row = await ctx.db
			.query('webhookKeys')
			.withIndex('by_kid', (q) => q.eq('kid', kid))
			.unique();
		if (row !== null) await ctx.db.patch('webhookKeys', row._id, { key });
		return null;
	}
});

export const reconnect = action({
	args: { connectionId: v.id('bankConnections') },
	returns: v.object({ linkToken: v.string() }),
	handler: async (ctx, { connectionId }) => {
		await requireOwner(ctx);
		const result = await runEffect(
			reconnectLinkToken(connectionId).pipe(Effect.provide(liveLayer(ctx))),
			toRefusal
		);
		if (result.kind === 'missing')
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'bankConnection' });
		if (result.kind === 'noToken') {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'bank_login_missing',
				field: 'bankConnection',
				message: 'This Bank Connection has no bank login to reconnect.'
			});
		}
		return { linkToken: result.linkToken };
	}
});

export const remove = action({
	args: { connectionId: v.id('bankConnections') },
	returns: v.null(),
	handler: async (ctx, { connectionId }) => {
		await requireOwner(ctx);
		await runEffect(removeItem(connectionId).pipe(Effect.provide(liveLayer(ctx))), () =>
			bankSyncService().available ? bankUnreachableOnRemove : bankSyncNeededToRemove
		);
		await ctx.runMutation(internal.bank.functions.forget, { connectionId, cursor: null });
		return null;
	}
});

const bankUnreachableOnRemove = {
	code: 'BANK_UNAVAILABLE',
	reason: 'bank_unavailable',
	message: "Couldn't reach the bank to remove this connection; try again later."
} as const satisfies Refusal;

const bankSyncNeededToRemove = {
	code: 'BANK_SYNC_UNAVAILABLE',
	reason: 'plaid_unconfigured',
	message:
		"Bank sync isn't set up on this server, so Budge can't sign out of this bank yet. Set it up, then remove the connection."
} as const satisfies Refusal;

export const forget = internalMutation({
	args: { connectionId: v.id('bankConnections'), cursor: v.union(v.string(), v.null()) },
	returns: v.null(),
	handler: async (ctx, { connectionId, cursor }) => {
		if ((await ctx.db.get('bankConnections', connectionId)) !== null) {
			await ctx.db.delete('bankConnections', connectionId);
		}
		const { page, isDone, continueCursor } = await ctx.db
			.query('connectionAccounts')
			.withIndex('by_connection_externalId', (q) => q.eq('connectionId', connectionId))
			.paginate({ numItems: MAX_FED_ACCOUNTS, cursor });
		for (const bankAccount of page) {
			await ctx.scheduler.runAfter(0, internal.bank.functions.forgetHeldAccount, {
				connectionAccountId: bankAccount._id
			});
		}
		if (!isDone) {
			await ctx.scheduler.runAfter(0, internal.bank.functions.forget, {
				connectionId,
				cursor: continueCursor
			});
		}
		return null;
	}
});

export const syncAfterReconnect = action({
	args: { connectionId: v.id('bankConnections') },
	returns: ownerSyncResult,
	handler: async (ctx, { connectionId }) => {
		await requireOwner(ctx);
		return await ownerSync(ctx, connectionId, { refresh: false, resume: true, discover: true });
	}
});

async function ownerSync(
	ctx: ActionCtx,
	connectionId: Id<'bankConnections'>,
	{
		refresh,
		resume = false,
		discover = false
	}: { refresh: boolean; resume?: boolean; discover?: boolean }
): Promise<Infer<typeof ownerSyncResult>> {
	if (!bankSyncService().available) {
		const paused = await ctx.runQuery(internal.bank.functions.needsReconnect, { connectionId });
		const refusal = paused ? needsLogin : syncUnavailable;
		throw publicError(refusal);
	}
	const outcome = await runEffect(
		syncConnection(connectionId, { refresh, resume, discover }).pipe(
			Effect.provide(liveLayer(ctx))
		),
		toRefusal
	);
	if (outcome.kind === 'missing')
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'bankConnection' });
	if (outcome.kind === 'paused') throw publicError(needsLogin);
	return outcome;
}

export const service = query({
	args: {},
	returns: v.object({
		available: v.boolean(),
		environment: v.union(v.literal('sandbox'), v.literal('production'))
	}),
	handler: async (ctx) => {
		await requireOwner(ctx);
		return bankSyncService();
	}
});

export const connect = action({
	args: {},
	returns: v.object({ linkToken: v.string() }),
	handler: async (ctx) => {
		await requireOwner(ctx);
		requireBankSync();
		const { cutoverDate } = await ctx.runQuery(api.cutover.functions.get, {});
		if (cutoverDate === null)
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'required',
				field: 'cutoverDate',
				message: 'Set the cutover date first.'
			});
		if (await ctx.runQuery(internal.bank.functions.atLimit, {}))
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'limit_exceeded',
				field: 'bankConnections',
				meta: { limit: MAX_BANK_CONNECTIONS },
				message: CONNECTION_LIMIT_REACHED
			});
		const linkToken = await runEffect(
			PlaidClient.use((plaid) =>
				plaid.linkTokenCreate({
					mode: 'create',
					webhook: plaidWebhookUrl(),
					clientUserId: OWNER_CLIENT_USER_ID
				})
			).pipe(Effect.provide(livePlaid)),
			toRefusal
		);
		return { linkToken };
	}
});

function institutionNameOrBank(institutionName: string | undefined) {
	const name = institutionName?.trim() ?? '';
	return name === '' ? 'Bank' : name;
}

export const finishConnect = action({
	args: { publicToken: v.string(), institutionName: v.optional(v.string()) },
	returns: v.id('bankConnections'),
	handler: async (ctx, { publicToken, institutionName }) => {
		await requireOwner(ctx);
		requireBankSync();
		const connectionId = await runEffect(
			connectItem({
				name: institutionNameOrBank(institutionName),
				publicToken,
				webhook: plaidWebhookUrl()
			}).pipe(Effect.provide(liveLayer(ctx))),
			toRefusal
		);
		await ctx.scheduler.runAfter(0, internal.bank.functions.sync, { connectionId });
		return connectionId;
	}
});

export const setup = internalAction({
	args: {
		name: v.string(),
		itemId: v.string(),
		accessToken: v.string(),
		accounts: v.array(v.object({ externalId: v.string(), accountId: v.id('accounts') }))
	},
	returns: v.object({ connectionId: v.id('bankConnections'), webhookSet: v.boolean() }),
	handler: async (ctx, { accessToken, ...input }) => {
		const setUp = await runEffect(
			setupConnection({
				...input,
				accessToken,
				webhook: plaidWebhookUrl()
			}).pipe(Effect.provide(liveLayer(ctx))),
			toRefusal
		);
		await ctx.scheduler.runAfter(0, internal.bank.functions.sync, {
			connectionId: setUp.connectionId
		});
		return setUp;
	}
});

export const retrySync = internalAction({
	args: {
		connectionId: v.id('bankConnections'),
		attempt: v.number(),
		resumeFrom: v.optional(v.number())
	},
	returns: v.null(),
	handler: async (ctx, { connectionId, attempt, resumeFrom }) => {
		await Effect.runPromise(
			syncConnection(connectionId, { refresh: false, attempt, resumeFrom }).pipe(
				Effect.ignore,
				Effect.provide(liveLayer(ctx))
			)
		);
		return null;
	}
});

export const flagItem = internalMutation({
	args: { itemId: v.string(), code: v.string() },
	returns: v.null(),
	handler: flagBankItem
});

export const credentials = internalQuery({
	args: { connectionId: v.id('bankConnections') },
	returns: v.union(
		v.literal('missing'),
		v.literal('noToken'),
		v.object({ itemId: v.string(), encryptedToken: v.string() })
	),
	handler: async (ctx, { connectionId }) => {
		const connection = await ctx.db.get('bankConnections', connectionId);
		if (connection === null) return 'missing' as const;
		const { provider } = connection;
		if (provider.kind !== 'plaid') return 'noToken' as const;
		return { itemId: provider.itemId, encryptedToken: provider.encryptedToken };
	}
});

export const recordConsent = internalMutation({
	args: {
		connectionId: v.id('bankConnections'),
		consentExpiresAt: v.union(v.number(), v.null()),
		checkedByLease: v.number()
	},
	returns: v.null(),
	handler: recordBankConsent
});

export const takeLease = internalMutation({
	args: {
		connectionId: v.id('bankConnections'),
		resume: v.boolean(),
		resumeFrom: v.optional(v.number()),
		discover: v.boolean()
	},
	returns: leaseResult,
	handler: takeSyncLease
});

export const apply = internalMutation({
	args: applyArgs,
	returns: applyResult,
	handler: applySyncPage
});

export const renewLease = internalMutation({
	args: { connectionId: v.id('bankConnections'), lease: v.number() },
	returns: v.union(v.number(), v.null()),
	handler: async (ctx, { connectionId, lease }) => {
		const connection = await ctx.db.get('bankConnections', connectionId);
		if (connection?.syncLeaseUntil !== lease) return null;
		const renewed = Date.now() + LEASE_MS;
		await ctx.db.patch('bankConnections', connectionId, { syncLeaseUntil: renewed });
		return renewed;
	}
});

export const fail = internalMutation({
	args: failArgs,
	returns: v.null(),
	handler: async (ctx, { connectionId, lease, attempt, resumeFrom, reason, message, status }) => {
		const connection = await ctx.db.get('bankConnections', connectionId);
		if (connection?.syncLeaseUntil !== lease) return null;
		const delay = status === 'shortLived' ? RETRY_DELAYS_MS[attempt] : undefined;
		if (delay !== undefined) {
			await ctx.scheduler.runAfter(delay, internal.bank.functions.retrySync, {
				connectionId,
				attempt: attempt + 1,
				...(resumeFrom === undefined ? {} : { resumeFrom })
			});
			await ctx.db.patch('bankConnections', connectionId, { syncLeaseUntil: undefined });
			return null;
		}
		await ctx.db.patch('bankConnections', connectionId, {
			syncLeaseUntil: undefined,
			lastError: { at: Date.now(), message, ...(reason === undefined ? {} : { reason }) },
			...(status === 'needsAttention'
				? { status, attentionNotices: (connection.attentionNotices ?? 0) + 1 }
				: {})
		});
		await syncAgainIfRequested(ctx, connection);
		return null;
	}
});

export const save = internalMutation({
	args: saveArgs,
	returns: v.id('bankConnections'),
	handler: saveBankConnection
});

const MAX_COUNTED = 1_000;
const MAX_HELD_LISTED = 50;

export const listHeldAccounts = query({
	args: {},
	returns: v.array(
		v.object({
			_id: v.id('connectionAccounts'),
			connectionId: v.id('bankConnections'),
			connectionName: v.string(),
			name: v.union(v.string(), v.null()),
			mask: v.union(v.string(), v.null()),
			kind: v.union(accountKind, v.null()),
			rows: v.number(),
			moreRows: v.boolean()
		})
	),
	handler: async (ctx) => {
		await requireOwner(ctx);
		const held = [];
		const accounts = await ctx.db
			.query('connectionAccounts')
			.withIndex('by_state', (q) => q.eq('state', 'held'))
			.take(MAX_HELD_LISTED);
		for (const account of accounts) {
			const connection = await ctx.db.get('bankConnections', account.connectionId);
			if (connection === null) continue;
			const rows = await heldRows(ctx, account._id, MAX_COUNTED + 1);
			held.push({
				_id: account._id,
				connectionId: connection._id,
				connectionName: connection.name,
				name: account.name ?? null,
				mask: account.mask ?? null,
				kind: account.state === 'mapped' ? null : (account.kind ?? null),
				rows: Math.min(rows.length, MAX_COUNTED),
				moreRows: rows.length > MAX_COUNTED
			});
		}
		return held;
	}
});

export const mapHeldAccount = mutation({
	args: { connectionAccountId: v.id('connectionAccounts'), accountId: v.id('accounts') },
	returns: v.null(),
	handler: async (ctx, { connectionAccountId, accountId }) => {
		await requireOwner(ctx);
		const held = await requireHeld(ctx, connectionAccountId);
		if ((await ctx.db.get('accounts', accountId)) === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
		await mapTo(ctx, held, accountId);
		return null;
	}
});

export const createHeldAccount = mutation({
	args: {
		connectionAccountId: v.id('connectionAccounts'),
		name: v.string(),
		kind: accountKind
	},
	returns: v.id('accounts'),
	handler: async (ctx, { connectionAccountId, name, kind }) => {
		await requireOwner(ctx);
		const held = await requireHeld(ctx, connectionAccountId);
		const accountId = await insertAccount(ctx, { name, kind, startingBalance: 0 });
		await mapTo(ctx, held, accountId);
		return accountId;
	}
});

export const ignoreHeldAccount = mutation({
	args: { connectionAccountId: v.id('connectionAccounts') },
	returns: v.null(),
	handler: async (ctx, { connectionAccountId }) => {
		await requireOwner(ctx);
		const held = await requireHeld(ctx, connectionAccountId);
		await setAside(ctx, held, 'ignored');
		await settleHeld(ctx, held._id);
		return null;
	}
});

export const stopSyncing = mutation({
	args: { connectionAccountId: v.id('connectionAccounts') },
	returns: v.null(),
	handler: async (ctx, { connectionAccountId }) => {
		await requireOwner(ctx);
		const mapped = await ctx.db.get('connectionAccounts', connectionAccountId);
		if (mapped === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'bankAccount' });
		if (mapped.state !== 'mapped') {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'bankAccount',
				message: "This bank Account doesn't feed a Budge Account."
			});
		}
		await setAside(ctx, mapped, 'ignored');
		return null;
	}
});

export const restoreIgnoredAccount = mutation({
	args: { connectionAccountId: v.id('connectionAccounts') },
	returns: v.null(),
	handler: async (ctx, { connectionAccountId }) => {
		await requireOwner(ctx);
		const ignored = await ctx.db.get('connectionAccounts', connectionAccountId);
		if (ignored === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'bankAccount' });
		if (ignored.state !== 'ignored') {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'bankAccount',
				message: "This bank Account isn't ignored."
			});
		}
		await setAside(ctx, ignored, 'held');
		return null;
	}
});

export const forgetHeldAccount = internalMutation({
	args: { connectionAccountId: v.id('connectionAccounts') },
	returns: v.null(),
	handler: async (ctx, { connectionAccountId }) => {
		const batch = await heldRows(ctx, connectionAccountId, HELD_BATCH);
		for (const row of batch) await dropHeldBankRow(ctx, row._id);
		if (batch.length === HELD_BATCH) {
			await ctx.scheduler.runAfter(0, internal.bank.functions.forgetHeldAccount, {
				connectionAccountId
			});
		} else if ((await ctx.db.get('connectionAccounts', connectionAccountId)) !== null) {
			await ctx.db.delete('connectionAccounts', connectionAccountId);
		}
		return null;
	}
});

export const suggestStartingBalance = action({
	args: { accountId: v.id('accounts') },
	returns: v.union(
		v.object({
			kind: v.literal('suggested'),
			startingBalance: v.number(),
			bankBalance: v.number(),
			imported: bankImports,
			source: bankSource
		}),
		v.object({ kind: v.literal('notSynced') }),
		v.object({ kind: v.literal('importing') }),
		v.object({ kind: v.literal('noBalance') })
	),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		const unfinished: boolean = await ctx.runQuery(internal.bank.functions.syncUnfinished, {
			accountId,
			now: Date.now()
		});
		if (unfinished) return { kind: 'importing' as const };
		return await runEffect(suggest(accountId).pipe(Effect.provide(liveLayer(ctx))), toRefusal);
	}
});

export const startingBalanceEvidence = query({
	args: { accountId: v.id('accounts') },
	returns: v.object({
		since: v.string(),
		imported: bankImports,
		source: v.union(bankSource, v.null())
	}),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		if ((await ctx.db.get('accounts', accountId)) === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
		const since = await requireCutoverDate(ctx);
		const source = await startingBalanceSource(ctx, accountId);
		return {
			since,
			imported: await bankImportsSince(ctx, accountId, since),
			source: source?.identity ?? null
		};
	}
});

export const syncUnfinished = internalQuery({
	args: { accountId: v.id('accounts'), now: v.number() },
	returns: v.boolean(),
	handler: async (ctx, { accountId, now }) => {
		for await (const mapped of feedsOf(ctx, accountId)) {
			const connection = await ctx.db.get('bankConnections', mapped.connectionId);
			if (connection?.provider.kind !== 'plaid') continue;
			const leased = (connection.syncLeaseUntil ?? 0) > now;
			if (leased || connection.provider.updateStart !== undefined) return true;
		}
		return false;
	}
});

export const discover = internalAction({
	args: { connectionId: v.id('bankConnections') },
	returns: v.null(),
	handler: async (ctx, { connectionId }) => {
		await runEffect(
			syncConnection(connectionId, { refresh: false, discover: true }).pipe(
				Effect.provide(liveLayer(ctx))
			),
			toRefusal
		);
		return null;
	}
});

export const settleHeldAccount = internalMutation({
	args: { connectionAccountId: v.id('connectionAccounts') },
	returns: v.null(),
	handler: async (ctx, { connectionAccountId }) => {
		await settleHeld(ctx, connectionAccountId);
		return null;
	}
});

export const recordAccounts = internalMutation({
	args: recordAccountsArgs,
	returns: v.null(),
	handler: recordBankAccounts
});

export const startingBalanceBasis = internalQuery({
	args: { accountId: v.id('accounts') },
	returns: basis,
	handler: async (ctx, { accountId }) => {
		const source = await startingBalanceSource(ctx, accountId);
		if (source === null) return { kind: 'notSynced' as const };
		const { bankAccount, connection, identity } = source;
		if (connection.provider.kind !== 'plaid') return { kind: 'notSynced' as const };
		for await (const mapped of feedsOf(ctx, accountId)) {
			if ((await heldRows(ctx, mapped._id, 1)).length > 0) return { kind: 'importing' as const };
		}

		const imported = await bankImportsSince(ctx, accountId, await requireCutoverDate(ctx));
		return {
			kind: 'synced' as const,
			itemId: connection.provider.itemId,
			encryptedToken: connection.provider.encryptedToken,
			externalId: bankAccount.externalId,
			source: identity,
			imported
		};
	}
});
