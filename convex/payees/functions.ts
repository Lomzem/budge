import { v } from 'convex/values';

import { internalMutation, mutation, query } from '../_generated/server';
import { findPayeeNamed, lastCategoryOf } from './model';
import { requireOwner } from '../shared/owner';
import { publicError } from '../shared/errors';
import { refreshPayeeSearchText } from '../transactions/ledger';

const PAYEE_LIST_LIMIT = 1_000;
const payeeChoice = v.object({ _id: v.id('payees'), name: v.string() });

export const list = query({
	args: {},
	returns: v.array(payeeChoice),
	handler: async (ctx) => {
		await requireOwner(ctx);
		const payees = await ctx.db.query('payees').withIndex('by_name').take(PAYEE_LIST_LIMIT);
		return payees.map(({ _id, name }) => ({ _id, name }));
	}
});

export const get = query({
	args: { payeeId: v.string() },
	returns: v.union(payeeChoice, v.null()),
	handler: async (ctx, { payeeId }) => {
		await requireOwner(ctx);
		const id = ctx.db.normalizeId('payees', payeeId);
		const payee = id === null ? null : await ctx.db.get('payees', id);
		return payee === null ? null : { _id: payee._id, name: payee.name };
	}
});

export const lastCategory = query({
	args: { name: v.string() },
	returns: v.union(v.id('categories'), v.null()),
	handler: async (ctx, { name }) => {
		await requireOwner(ctx);
		const payee = await findPayeeNamed(ctx, name);
		return (payee === null ? undefined : await lastCategoryOf(ctx, payee)) ?? null;
	}
});

export const rename = mutation({
	args: { payeeId: v.id('payees'), name: v.string() },
	returns: v.null(),
	handler: async (ctx, { payeeId, name }) => {
		await requireOwner(ctx);
		const payee = await ctx.db.get('payees', payeeId);
		if (payee === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'payee' });
		const trimmed = name.trim();
		if (trimmed === '')
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'required',
				field: 'name',
				message: 'A Payee needs a name.'
			});
		if (trimmed === payee.name) return null;
		if ((await findPayeeNamed(ctx, trimmed)) !== null) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'duplicate_name',
				field: 'payee',
				meta: { name: trimmed },
				message: 'Another Payee already has this name.'
			});
		}
		await ctx.db.patch('payees', payeeId, { name: trimmed });
		await refreshPayeeSearchText(ctx, payeeId, null);
		return null;
	}
});

export const refreshSearchText = internalMutation({
	args: { payeeId: v.id('payees'), cursor: v.string() },
	returns: v.null(),
	handler: async (ctx, { payeeId, cursor }) => {
		await refreshPayeeSearchText(ctx, payeeId, cursor);
		return null;
	}
});
