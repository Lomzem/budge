import { v } from 'convex/values';

import { mutation, query } from '../_generated/server';
import { readPaymentCategory } from '../categories/model';
import { publicError } from '../shared/errors';
import { requireName } from '../shared/input';
import { requireOwner } from '../shared/owner';
import { accountKind } from '../shared/validators';
import {
	accountRows,
	confirmStartingBalance,
	insertAccount,
	readAccounts,
	startingBalanceOf
} from './model';
import { readClearedBalance, reconcileAccount } from './reconciliation';

export const list = query({
	args: {},
	returns: accountRows,
	handler: async (ctx) => {
		await requireOwner(ctx);
		return await readAccounts(ctx);
	}
});

export const create = mutation({
	args: { name: v.string(), kind: accountKind, startingBalance: v.number() },
	returns: v.id('accounts'),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		return await insertAccount(ctx, args);
	}
});

export const setStartingBalance = mutation({
	args: { accountId: v.id('accounts'), startingBalance: v.number() },
	returns: v.null(),
	handler: async (ctx, { accountId, startingBalance }) => {
		await requireOwner(ctx);
		await confirmStartingBalance(ctx, accountId, startingBalance);
		return null;
	}
});

export const startingBalance = query({
	args: { accountId: v.id('accounts') },
	returns: v.union(v.number(), v.null()),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		return (await startingBalanceOf(ctx, accountId))?.amount ?? null;
	}
});

export const rename = mutation({
	args: { accountId: v.id('accounts'), name: v.string() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const name = requireName(args.name);
		if ((await ctx.db.get('accounts', args.accountId)) === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
		await ctx.db.patch('accounts', args.accountId, { name });
		const cardPaymentCategory = await readPaymentCategory(ctx, args.accountId);
		if (cardPaymentCategory !== null) {
			await ctx.db.patch('categories', cardPaymentCategory._id, { name });
		}
		return null;
	}
});

export const reorder = mutation({
	args: { accountIds: v.array(v.id('accounts')) },
	returns: v.null(),
	handler: async (ctx, { accountIds }) => {
		await requireOwner(ctx);
		const existing = new Set<string>();
		for await (const account of ctx.db.query('accounts')) existing.add(account._id);
		const named = new Set<string>(accountIds);
		if (
			named.size !== accountIds.length ||
			named.size !== existing.size ||
			accountIds.some((id) => !existing.has(id))
		) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'accounts',
				message: 'List every Account once.'
			});
		}
		for (const [position, accountId] of accountIds.entries()) {
			await ctx.db.patch('accounts', accountId, { position });
		}
		return null;
	}
});

export const clearedBalance = query({
	args: { accountId: v.id('accounts') },
	returns: v.object({
		balance: v.number(),
		unapproved: v.object({ count: v.number(), complete: v.boolean() })
	}),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		return await readClearedBalance(ctx, accountId);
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
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		return await reconcileAccount(ctx, args);
	}
});
