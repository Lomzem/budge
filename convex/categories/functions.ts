import { v } from 'convex/values';

import { mutation, query } from '../_generated/server';
import {
	categoryTree,
	insertCategory,
	insertGroup,
	mergeCategory,
	moveCategory,
	moveCategoryGroup,
	readCategoryTree,
	removeCategoryGroup,
	requireOwnCategory,
	requireOwnGroup
} from './model';
import { requireName } from '../shared/input';
import { requireOwner } from '../shared/owner';
import { publicError } from '../shared/errors';
import type { Rows } from '../shared/db';
import { requireTarget, targetValidator } from '../budget/model';

export const list = query({
	args: {},
	returns: categoryTree,
	handler: async (ctx) => {
		await requireOwner(ctx);
		return await readCategoryTree(ctx);
	}
});

export const createGroup = mutation({
	args: { name: v.string() },
	returns: v.id('categoryGroups'),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		return await insertGroup(ctx, requireName(args.name));
	}
});

export const create = mutation({
	args: { groupId: v.id('categoryGroups'), name: v.string() },
	returns: v.id('categories'),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const name = requireName(args.name);
		const group = await ctx.db.get('categoryGroups', args.groupId);
		if (group === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'categoryGroup' });
		if (group.kind !== 'normal') {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'system_managed',
				field: 'categoryGroup',
				message: 'Budge manages that group.'
			});
		}
		return await insertCategory(ctx, group._id, name);
	}
});

export const rename = mutation({
	args: { categoryId: v.id('categories'), name: v.string() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const name = requireName(args.name);
		const category = await requireOwnCategory(ctx, args.categoryId);
		await ctx.db.patch('categories', category._id, { name });
		return null;
	}
});

export const setTarget = mutation({
	args: { categoryId: v.id('categories'), target: v.union(targetValidator, v.null()) },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const target = args.target === null ? undefined : requireTarget(args.target);
		const category = await requireOwnCategory(ctx, args.categoryId);
		await ctx.db.patch('categories', category._id, { target });
		return null;
	}
});

export const renameGroup = mutation({
	args: { groupId: v.id('categoryGroups'), name: v.string() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const name = requireName(args.name);
		const group = await requireOwnGroup(ctx, args.groupId);
		await ctx.db.patch('categoryGroups', group._id, { name });
		return null;
	}
});

export const move = mutation({
	args: { categoryId: v.id('categories'), groupId: v.id('categoryGroups'), index: v.number() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await moveCategory(ctx, args);
		return null;
	}
});

export const moveGroup = mutation({
	args: { groupId: v.id('categoryGroups'), index: v.number() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await moveCategoryGroup(ctx, args);
		return null;
	}
});

export const setHidden = mutation({
	args: { categoryId: v.id('categories'), hidden: v.boolean() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const category = await requireOwnCategory(ctx, args.categoryId);
		await ctx.db.patch('categories', category._id, { hidden: args.hidden });
		return null;
	}
});

export const setGroupHidden = mutation({
	args: { groupId: v.id('categoryGroups'), hidden: v.boolean() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const group = await requireOwnGroup(ctx, args.groupId);
		await ctx.db.patch('categoryGroups', group._id, { hidden: args.hidden });
		return null;
	}
});

const MERGE_PREVIEW_LIMIT = 250;
const previewCount = v.union(v.number(), v.object({ moreThan: v.literal(MERGE_PREVIEW_LIMIT) }));

async function countForPreview(rows: Rows<unknown>) {
	const count = (await rows.take(MERGE_PREVIEW_LIMIT + 1)).length;
	return count > MERGE_PREVIEW_LIMIT ? ({ moreThan: MERGE_PREVIEW_LIMIT } as const) : count;
}

export const mergePreview = query({
	args: { categoryId: v.id('categories') },
	returns: v.object({
		transactions: previewCount,
		splitLines: previewCount,
		assignedMonths: previewCount,
		removesTarget: v.boolean()
	}),
	handler: async (ctx, { categoryId }) => {
		await requireOwner(ctx);
		const category = await requireOwnCategory(ctx, categoryId);
		const transactions = ctx.db
			.query('transactions')
			.withIndex('by_category_date', (q) => q.eq('categoryId', categoryId));
		const splitLines = ctx.db
			.query('transactionSplits')
			.withIndex('by_category_date', (q) => q.eq('categoryId', categoryId));
		const assignments = ctx.db
			.query('assignments')
			.withIndex('by_category_month', (q) => q.eq('categoryId', categoryId));
		return {
			transactions: await countForPreview(transactions),
			splitLines: await countForPreview(splitLines),
			assignedMonths: await countForPreview(assignments),
			removesTarget: category.target !== undefined
		};
	}
});

export const remove = mutation({
	args: { categoryId: v.id('categories'), destinationId: v.id('categories') },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await mergeCategory(ctx, args);
		return null;
	}
});

export const removeGroup = mutation({
	args: {
		groupId: v.id('categoryGroups'),
		destinationGroupId: v.optional(v.id('categoryGroups'))
	},
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await removeCategoryGroup(ctx, args);
		return null;
	}
});
