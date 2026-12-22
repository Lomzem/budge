import { v } from 'convex/values';

import { computeBudget } from '../../src/lib/features/budget/domain/budget';
import { MAX_PLAN_CHANGES } from '../../src/lib/features/budget/domain/budgetPlan';
import { isIsoDate, isIsoMonth } from '../../src/lib/shared/domain/date';
import type { Doc, Id } from '../_generated/dataModel';
import { mutation, type MutationCtx, query } from '../_generated/server';
import { publicError } from '../shared/errors';
import {
	requireCents,
	requireIsoDate,
	requireSafeCents,
	requireTodaySomewhere
} from '../shared/input';
import { requireOwner } from '../shared/owner';
import {
	budgetMonth,
	categoryIn,
	MAX_ASSIGN_OPERATIONS,
	planFunding,
	readBudget,
	readBudgetInput,
	readOverspending,
	readShortfall,
	requireAssignable,
	requireBudgetMonth,
	updateAssigned,
	writeAssigned
} from './model';

export const month = query({
	args: { month: v.string(), today: v.string() },
	returns: budgetMonth,
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		if (!isIsoMonth(args.month) || !isIsoDate(args.today))
			throw publicError({ code: 'INVALID_INPUT', reason: 'invalid_date', field: 'month' });
		return await readBudget(ctx, args.month, args.today);
	}
});

function serverToday() {
	return new Date().toISOString().slice(0, 10);
}

const appliedAssignment = v.object({
	categoryId: v.id('categories'),
	before: v.number(),
	after: v.number()
});

const appliedResult = v.object({
	applied: v.array(appliedAssignment)
});

const addedAppliedResult = v.object({
	added: v.number(),
	applied: v.array(appliedAssignment)
});

export const setAssigned = mutation({
	args: { month: v.string(), categoryId: v.id('categories'), amount: v.number() },
	returns: appliedResult,
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const amount = requireCents(args.amount);
		await requireBudgetMonth(ctx, args.month);
		await requireAssignable(ctx, args.categoryId);
		const result = await updateAssigned(ctx, args.month, args.categoryId, () => amount);
		return { applied: [{ categoryId: args.categoryId, ...result }] };
	}
});

export const moveMoney = mutation({
	args: {
		month: v.string(),
		fromCategoryId: v.id('categories'),
		toCategoryId: v.id('categories'),
		amount: v.number()
	},
	returns: appliedResult,
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const amount = requireCents(args.amount);
		if (amount <= 0)
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'invalid_amount',
				field: 'amount',
				meta: { aboveCents: 0 },
				message: 'Enter an amount above zero.'
			});
		if (args.fromCategoryId === args.toCategoryId) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'same_destination',
				field: 'category',
				message: 'Pick another Category.'
			});
		}
		await requireBudgetMonth(ctx, args.month);
		await requireAssignable(ctx, args.fromCategoryId);
		await requireAssignable(ctx, args.toCategoryId);
		const from = await updateAssigned(
			ctx,
			args.month,
			args.fromCategoryId,
			(assigned) => assigned - amount
		);
		const to = await updateAssigned(
			ctx,
			args.month,
			args.toCategoryId,
			(assigned) => assigned + amount
		);
		return {
			applied: [
				{ categoryId: args.fromCategoryId, ...from },
				{ categoryId: args.toCategoryId, ...to }
			]
		};
	}
});

export const cover = mutation({
	args: { month: v.string(), categoryId: v.id('categories') },
	returns: addedAppliedResult,
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await requireBudgetMonth(ctx, args.month);
		await requireAssignable(ctx, args.categoryId);
		const shortfall = await readOverspending(ctx, { ...args, today: serverToday() });
		if (shortfall > 0) {
			const result = await updateAssigned(
				ctx,
				args.month,
				args.categoryId,
				(assigned) => assigned + shortfall
			);
			return { added: shortfall, applied: [{ categoryId: args.categoryId, ...result }] };
		}
		return { added: 0, applied: [] };
	}
});

export const assignNeeded = mutation({
	args: { month: v.string(), categoryId: v.id('categories') },
	returns: addedAppliedResult,
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await requireBudgetMonth(ctx, args.month);
		await requireAssignable(ctx, args.categoryId);
		const needed = await readShortfall(ctx, { ...args, today: serverToday() });
		if (needed > 0) {
			const result = await updateAssigned(
				ctx,
				args.month,
				args.categoryId,
				(assigned) => assigned + needed
			);
			return { added: needed, applied: [{ categoryId: args.categoryId, ...result }] };
		}
		return { added: 0, applied: [] };
	}
});

export const fundTargets = mutation({
	args: {
		month: v.string(),
		groupId: v.id('categoryGroups'),
		today: v.optional(v.string()),
		expectedTotalCents: v.optional(v.number()),
		expectedTargets: v.optional(
			v.array(v.object({ categoryId: v.id('categories'), needed: v.number() }))
		)
	},
	returns: addedAppliedResult,
	handler: async (
		ctx,
		{ month, groupId, today = serverToday(), expectedTotalCents, expectedTargets }
	) => {
		await requireOwner(ctx);
		await requireBudgetMonth(ctx, month);
		requireIsoDate(today);
		requireTodaySomewhere(today, Date.now());
		const inputs = await readBudgetInput(ctx, month, today);
		const group = computeBudget(inputs).groups.find((row) => row.id === groupId);
		if (!group)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'categoryGroup' });
		const targets = group.categories.flatMap(({ id, assigned, target }) =>
			target !== null && target.needed > 0
				? [{ categoryId: id, assigned, needed: target.needed }]
				: []
		);
		if (targets.length > MAX_ASSIGN_OPERATIONS) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'limit_exceeded',
				field: 'targets',
				meta: { limit: MAX_ASSIGN_OPERATIONS },
				message: `Fund at most ${String(MAX_ASSIGN_OPERATIONS)} Targets at once.`
			});
		}
		const total = targets.reduce((sum, row) => sum + row.needed, 0);
		const preview = new Map(expectedTargets?.map((row) => [row.categoryId, row.needed]));
		if (
			(expectedTotalCents !== undefined && total !== expectedTotalCents) ||
			(expectedTargets !== undefined &&
				(expectedTargets.length !== targets.length ||
					targets.some(({ categoryId, needed }) => preview.get(categoryId) !== needed)))
		) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'targets',
				message: 'Targets changed. Review the group and try again.'
			});
		}
		if (total === 0) return { added: 0, applied: [] };
		const plan = planFunding(
			inputs,
			targets.map(({ categoryId, assigned, needed }) => ({
				op: 'setAssigned',
				categoryId,
				amount: assigned + needed
			}))
		);
		const applied: { categoryId: Id<'categories'>; before: number; after: number }[] = [];
		for (const [categoryId, amount] of plan.changedAssigned) {
			const result = await updateAssigned(ctx, month, categoryId, () => amount);
			applied.push({ categoryId, ...result });
		}
		return { added: total, applied };
	}
});

async function readExistingAssignments(
	ctx: MutationCtx,
	month: string,
	categoryIds: readonly Id<'categories'>[]
): Promise<Map<Id<'categories'>, Doc<'assignments'> | null>> {
	const entries = await Promise.all(
		categoryIds.map(async (categoryId) => {
			const row = await ctx.db
				.query('assignments')
				.withIndex('by_month_category', (q) => q.eq('month', month).eq('categoryId', categoryId))
				.unique();
			return [categoryId, row] as const;
		})
	);
	return new Map(entries);
}

function validatePlanChanges(
	changes: readonly { categoryId: Id<'categories'>; amount: number }[]
): { categoryId: Id<'categories'>; amount: number }[] {
	if (changes.length < 1 || changes.length > MAX_PLAN_CHANGES) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'out_of_range',
			field: 'categories',
			meta: { min: 1, max: MAX_PLAN_CHANGES },
			message: `Apply between 1 and ${String(MAX_PLAN_CHANGES)} Category changes at once.`
		});
	}
	const seen = new Set<Id<'categories'>>();
	return changes.map(({ categoryId, amount }) => {
		if (seen.has(categoryId)) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'duplicate_entry',
				field: 'category',
				message: 'Each Category may appear only once.'
			});
		}
		seen.add(categoryId);
		return { categoryId, amount: requireCents(amount) };
	});
}

function validateExpectedAssignments(
	expected: readonly { categoryId: Id<'categories'>; assigned: number }[],
	changes: readonly { categoryId: Id<'categories'>; amount: number }[]
): { categoryId: Id<'categories'>; assigned: number }[] {
	if (expected.length !== changes.length) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			field: 'assigned',
			message: 'Expected assignments must match each changed Category.'
		});
	}
	const changedIds = new Set<Id<'categories'>>(changes.map(({ categoryId }) => categoryId));
	const seen = new Set<Id<'categories'>>();
	return expected.map(({ categoryId, assigned }) => {
		if (seen.has(categoryId) || !changedIds.has(categoryId)) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'invalid_request',
				field: 'assigned',
				message: 'Expected assignments must match each changed Category.'
			});
		}
		seen.add(categoryId);
		return { categoryId, assigned: requireCents(assigned) };
	});
}

function validateExpectedAvailable(
	expectedAvailable: readonly { categoryId: Id<'categories'>; available: number }[] | undefined
): { categoryId: Id<'categories'>; available: number }[] | undefined {
	if (expectedAvailable === undefined || expectedAvailable.length === 0) return undefined;
	if (expectedAvailable.length > MAX_PLAN_CHANGES) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'limit_exceeded',
			field: 'categories',
			meta: { limit: MAX_PLAN_CHANGES },
			message: `Check at most ${String(MAX_PLAN_CHANGES)} expected Categories at once.`
		});
	}
	const seen = new Set<Id<'categories'>>();
	return expectedAvailable.map(({ categoryId, available }) => {
		if (seen.has(categoryId)) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'duplicate_entry',
				field: 'category',
				message: 'Each expected Category may appear only once.'
			});
		}
		seen.add(categoryId);
		return { categoryId, available: requireSafeCents(available) };
	});
}

async function requireMatchingBudgetState(
	ctx: MutationCtx,
	month: string,
	today: string,
	expectedAvailable: readonly { categoryId: Id<'categories'>; available: number }[] | undefined,
	expectedReadyToAssign: number | undefined
) {
	const budget = await readBudget(ctx, month, today);
	if (
		expectedReadyToAssign !== undefined &&
		budget.readyToAssign.amount !== expectedReadyToAssign
	) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'conflict',
			field: 'budget',
			message: 'Budget changed since this action was prepared. Refresh and try again.'
		});
	}
	for (const item of expectedAvailable ?? []) {
		if (categoryIn(budget, item.categoryId)?.available !== item.available) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'budget',
				message: 'Budget changed since this action was prepared. Refresh and try again.'
			});
		}
	}
}

export const applyPlan = mutation({
	args: {
		month: v.string(),
		changes: v.array(v.object({ categoryId: v.id('categories'), amount: v.number() })),
		expected: v.array(v.object({ categoryId: v.id('categories'), assigned: v.number() })),
		expectedAvailable: v.optional(
			v.array(v.object({ categoryId: v.id('categories'), available: v.number() }))
		),
		expectedReadyToAssign: v.optional(v.number()),
		today: v.optional(v.string())
	},
	returns: v.object({
		month: v.string(),
		applied: v.array(appliedAssignment)
	}),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await requireBudgetMonth(ctx, args.month);
		const today = args.today ?? serverToday();
		if (args.today !== undefined) {
			requireIsoDate(today);
			requireTodaySomewhere(today, Date.now());
		}
		const changes = validatePlanChanges(args.changes);
		const expected = validateExpectedAssignments(args.expected, changes);
		const expectedAvailable = validateExpectedAvailable(args.expectedAvailable);
		const expectedReadyToAssign =
			args.expectedReadyToAssign === undefined
				? undefined
				: requireSafeCents(args.expectedReadyToAssign);
		const categoryIds = changes.map(({ categoryId }) => categoryId);
		await Promise.all(categoryIds.map((categoryId) => requireAssignable(ctx, categoryId)));
		const existing = await readExistingAssignments(ctx, args.month, categoryIds);
		for (const item of expected) {
			if ((existing.get(item.categoryId)?.amount ?? 0) !== item.assigned) {
				throw publicError({
					code: 'INVALID_INPUT',
					reason: 'conflict',
					field: 'assigned',
					message: 'Assigned amounts changed. Review and try again.'
				});
			}
		}
		if (expectedAvailable !== undefined || expectedReadyToAssign !== undefined) {
			await requireMatchingBudgetState(
				ctx,
				args.month,
				today,
				expectedAvailable,
				expectedReadyToAssign
			);
		}
		const applied: { categoryId: Id<'categories'>; before: number; after: number }[] = [];
		for (const { categoryId, amount } of changes) {
			const result = await writeAssigned(
				ctx,
				args.month,
				categoryId,
				() => amount,
				existing.get(categoryId) ?? null
			);
			applied.push({ categoryId, ...result });
		}
		return { month: args.month, applied };
	}
});
