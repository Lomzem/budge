import { v } from 'convex/values';

import { UNAPPROVED_COUNT_LIMIT } from '../src/lib/features/transactions/domain/unapproved';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type QueryCtx } from './_generated/server';
import { ensureReadyToAssign } from './lib/categories';
import { requireCents } from './lib/input';
import { accountBalances } from './lib/monthlyTotals';
import { requireOwner } from './lib/owner';
import { publicError } from './lib/publicError';
import { insertTransaction, markCleared, transactionFields } from './lib/transactions';

export const clearedBalance = query({
	args: { accountId: v.id('accounts') },
	returns: v.object({
		balance: v.number(),
		unapproved: v.object({ count: v.number(), complete: v.boolean() })
	}),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		await requireAccount(ctx, accountId);
		const unapproved = await ctx.db
			.query('transactions')
			.withIndex('by_account_approved_date', (q) =>
				q.eq('accountId', accountId).eq('approved', false)
			)
			.take(UNAPPROVED_COUNT_LIMIT + 1);
		return {
			balance: await clearedBalanceOf(ctx, accountId),
			unapproved: {
				count: unapproved
					.slice(0, UNAPPROVED_COUNT_LIMIT)
					.filter((transaction) => transaction.cleared === 'cleared').length,
				complete: unapproved.length <= UNAPPROVED_COUNT_LIMIT
			}
		};
	}
});

export const reconcile = mutation({
	args: {
		accountId: v.id('accounts'),
		balance: v.number(),
		date: v.string(),
		expectedClearedBalance: v.optional(v.number())
	},
	returns: v.number(),
	handler: async (ctx, { accountId, balance, date, expectedClearedBalance }) => {
		await requireOwner(ctx);
		await requireAccount(ctx, accountId);
		const clearedBalance = await clearedBalanceOf(ctx, accountId);
		if (expectedClearedBalance !== undefined && clearedBalance !== expectedClearedBalance) {
			throw publicError(
				'INVALID_INPUT',
				'Cleared balance changed. Review the adjustment and try again.'
			);
		}
		const adjustment = requireCents(balance) - clearedBalance;
		const fields = await transactionFields(ctx, {
			accountId,
			date,
			amount: adjustment,
			payee: 'Reconciliation Adjustment',
			categoryId: await ensureReadyToAssign(ctx),
			memo: ''
		});
		if (adjustment !== 0) {
			await insertTransaction(ctx, { ...fields, cleared: 'cleared', approved: true });
		}
		const cleared: Doc<'transactions'>[] = [];
		for await (const transaction of byCleared(ctx, accountId, 'cleared')) {
			cleared.push(transaction);
		}
		for (const transaction of cleared) {
			await markCleared(ctx, transaction._id, 'reconciled');
		}
		await ctx.db.patch('accounts', accountId, { lastReconciledOn: date });
		return adjustment;
	}
});

async function requireAccount(ctx: QueryCtx, accountId: Id<'accounts'>) {
	const account = await ctx.db.get('accounts', accountId);
	if (account === null) throw publicError('NOT_FOUND');
	return account;
}

async function clearedBalanceOf(ctx: QueryCtx, accountId: Id<'accounts'>) {
	let balance = (await accountBalances(ctx)).get(accountId) ?? 0;
	for await (const transaction of byCleared(ctx, accountId, 'uncleared')) {
		balance -= transaction.amount;
	}
	return balance;
}

function byCleared(
	ctx: QueryCtx,
	accountId: Id<'accounts'>,
	cleared: Doc<'transactions'>['cleared']
) {
	return ctx.db
		.query('transactions')
		.withIndex('by_account_cleared_date', (q) =>
			q.eq('accountId', accountId).eq('cleared', cleared)
		);
}
