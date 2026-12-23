import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { requireCutoverDate } from '../cutover/model';
import { applyBankRows, type IncomingRow, planBankRows } from '../imports/model';
import { ImportedPayees } from '../payees/model';
import { publicError } from '../shared/errors';
import { dropHeldBankRow } from '../transactions/ledger';
import { findConnectionAccount } from './connections';

export const HELD_BATCH = 200;
const MAX_CONNECTION_ACCOUNTS = 50;

export async function recordBankAccounts(
	ctx: MutationCtx,
	{
		connectionId,
		answersRequestAt,
		accounts
	}: {
		connectionId: Id<'bankConnections'>;
		answersRequestAt?: number | null | undefined;
		accounts: {
			externalId: string;
			name: string;
			mask?: string | undefined;
			kind?: 'cash' | 'creditCard' | undefined;
		}[];
	}
) {
	if (accounts.length > MAX_CONNECTION_ACCOUNTS) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'limit_exceeded',
			field: 'accounts',
			meta: { limit: MAX_CONNECTION_ACCOUNTS },
			message: `A Bank Connection has at most ${String(MAX_CONNECTION_ACCOUNTS)} Accounts.`
		});
	}
	const connection = await ctx.db.get('bankConnections', connectionId);
	if (connection === null) return null;
	for (const { externalId, name, mask, kind } of accounts) {
		const known = await findConnectionAccount(ctx, connectionId, externalId);
		if (known === null) {
			await ctx.db.insert('connectionAccounts', {
				connectionId,
				externalId,
				name,
				...(mask === undefined ? {} : { mask }),
				...(kind === undefined ? {} : { kind }),
				state: 'held'
			});
		} else if (known.state === 'mapped') {
			await ctx.db.patch('connectionAccounts', known._id, { name, mask });
		} else {
			await ctx.db.patch('connectionAccounts', known._id, { name, mask, kind });
		}
	}
	if (answersRequestAt != null && connection.accountsCheckRequestedAt === answersRequestAt) {
		await ctx.db.patch('bankConnections', connectionId, { accountsCheckRequestedAt: undefined });
	}
	return null;
}

export async function requireHeld(ctx: MutationCtx, connectionAccountId: Id<'connectionAccounts'>) {
	const held = await ctx.db.get('connectionAccounts', connectionAccountId);
	if (held === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'bankAccount' });
	if (held.state !== 'held') {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'conflict',
			field: 'bankAccount',
			message: 'This bank Account is already mapped or ignored.'
		});
	}
	return held;
}

export async function setAside(
	ctx: MutationCtx,
	bankAccount: Doc<'connectionAccounts'>,
	state: 'held' | 'ignored'
) {
	const { connectionId, externalId, name, mask } = bankAccount;
	const kind =
		bankAccount.state === 'mapped'
			? (await ctx.db.get('accounts', bankAccount.accountId))?.kind
			: bankAccount.kind;
	await ctx.db.replace('connectionAccounts', bankAccount._id, {
		connectionId,
		externalId,
		...(name === undefined ? {} : { name }),
		...(mask === undefined ? {} : { mask }),
		...(kind === undefined ? {} : { kind }),
		state
	});
}

export async function mapTo(
	ctx: MutationCtx,
	held: Doc<'connectionAccounts'>,
	accountId: Id<'accounts'>
) {
	const { connectionId, externalId, name, mask } = held;
	await ctx.db.replace('connectionAccounts', held._id, {
		connectionId,
		externalId,
		...(name === undefined ? {} : { name }),
		...(mask === undefined ? {} : { mask }),
		state: 'mapped',
		accountId
	});
	await settleHeld(ctx, held._id);
}

export function feedsOf(ctx: QueryCtx, accountId: Id<'accounts'>) {
	return ctx.db
		.query('connectionAccounts')
		.withIndex('by_accountId', (q) => q.eq('accountId', accountId));
}

export async function heldRows(
	ctx: QueryCtx,
	connectionAccountId: Id<'connectionAccounts'>,
	limit: number
) {
	return await ctx.db
		.query('imports')
		.withIndex('by_connectionAccountId_state', (q) =>
			q.eq('connectionAccountId', connectionAccountId).eq('state', 'held')
		)
		.take(limit);
}

export async function settleHeld(ctx: MutationCtx, connectionAccountId: Id<'connectionAccounts'>) {
	const owner = await ctx.db.get('connectionAccounts', connectionAccountId);
	if (owner === null || owner.state === 'held') return;
	const batch = await heldRows(ctx, connectionAccountId, HELD_BATCH);
	if (owner.state !== 'mapped') {
		for (const row of batch) await dropHeldBankRow(ctx, row._id);
	} else {
		const cutoverDate = await requireCutoverDate(ctx);
		const rows: IncomingRow[] = [];
		for (const row of batch) {
			if (row.date < cutoverDate) await dropHeldBankRow(ctx, row._id);
			else {
				rows.push({
					date: row.date,
					amount: row.amount,
					bankText: row.bankText,
					...(row.sourceId === undefined ? {} : { sourceId: row.sourceId }),
					...(row.merchantName === undefined ? {} : { merchantName: row.merchantName }),
					heldId: row._id
				});
			}
		}
		const plan = await planBankRows(ctx, owner.accountId, 'plaid', rows, connectionAccountId);
		await applyBankRows(
			ctx,
			owner.accountId,
			'plaid',
			plan,
			new ImportedPayees(),
			connectionAccountId
		);
	}
	if (batch.length === HELD_BATCH) {
		await ctx.scheduler.runAfter(0, internal.bank.functions.settleHeldAccount, {
			connectionAccountId
		});
	}
}
