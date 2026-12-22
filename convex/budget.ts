import { v } from 'convex/values';

import { computeBudget } from '../src/lib/features/budget/domain/budget';
import { MAX_PLAN_CHANGES } from '../src/lib/features/budget/domain/budgetPlan';
import { isIsoDate, isIsoMonth } from '../src/lib/shared/domain/date';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type MutationCtx } from './_generated/server';
import { MAX_ASSIGN_OPERATIONS } from './lib/agentLimits';
import { planFunding } from './lib/assignMoney';
import {
	categoryIn,
	overspendingOf,
	readBudget,
	readBudgetInput,
	readCategoryBudget,
	requireAssignable,
	requireBudgetMonth,
	shortfallOf,
	updateAssigned,
	writeAssigned
} from './lib/budget';
import { requireCents, requireSafeCents, requireTodaySomewhere } from './lib/input';
import { requireIsoDate } from './lib/settings';
import { requireOwner } from './lib/owner';
import { publicError } from './lib/publicError';
import { targetValidator } from './lib/targets';

const totals = { assigned: v.number(), activity: v.number(), available: v.number() };

const status = v.union(
	v.literal('funded'),
	v.literal('underfunded'),
	v.literal('overspent'),
	v.literal('empty')
);

const categoryBudget = v.object({
	id: v.id('categories'),
	name: v.string(),
	priorAvailable: v.number(),
	...totals,
	status,
	target: v.union(
		v.object({
			definition: targetValidator,
			needed: v.number(),
			progress: v.number(),
			dueDate: v.union(v.string(), v.null())
		}),
		v.null()
	),
	payment: v.union(
		v.object({
			accountId: v.id('accounts'),
			waitingOn: v.array(
				v.object({ id: v.id('categories'), name: v.string(), amount: v.number() })
			),
			uncovered: v.number()
		}),
		v.null()
	),
	history: v.object({
		lastMonthAssigned: v.number(),
		lastMonthSpent: v.number(),
		avgAssigned: v.number(),
		avgSpent: v.number(),
		overfunded: v.number()
	})
});

export const budgetMonth = v.object({
	month: v.string(),
	firstMonth: v.union(v.string(), v.null()),
	readyToAssign: v.object({
		amount: v.number(),
		uncategorized: v.number(),
		breakdown: v.object({
			income: v.number(),
			uncategorized: v.number(),
			assignedThisMonth: v.number(),
			assignedOtherMonths: v.number(),
			futureIncomeExcluded: v.number()
		})
	}),
	uncategorizedCount: v.number(),
	groups: v.array(
		v.object({
			id: v.id('categoryGroups'),
			name: v.string(),
			kind: v.union(v.literal('normal'), v.literal('creditCardPayments')),
			...totals,
			categories: v.array(categoryBudget)
		})
	),
	hidden: v.array(categoryBudget),
	overspent: v.array(v.object({ id: v.id('categories'), name: v.string(), available: v.number() })),
	upcoming: v.array(
		v.object({
			id: v.id('categories'),
			name: v.string(),
			dueDate: v.string(),
			amount: v.number(),
			funded: v.boolean(),
			overdue: v.optional(v.literal(true))
		})
	)
});

export const month = query({
	args: { month: v.string(), today: v.string() },
	returns: budgetMonth,
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		if (!isIsoMonth(args.month) || !isIsoDate(args.today)) throw publicError('INVALID_INPUT');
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
		if (amount <= 0) throw publicError('INVALID_INPUT', 'Enter an amount above zero.');
		if (args.fromCategoryId === args.toCategoryId) {
			throw publicError('INVALID_INPUT', 'Pick another Category.');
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
		const shortfall = overspendingOf(
			await readCategoryBudget(ctx, { ...args, today: serverToday() })
		);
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
		const needed = shortfallOf(await readCategoryBudget(ctx, { ...args, today: serverToday() }));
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
		if (!group) throw publicError('NOT_FOUND');
		const targets = group.categories.flatMap(({ id, assigned, target }) =>
			target !== null && target.needed > 0
				? [{ categoryId: id, assigned, needed: target.needed }]
				: []
		);
		if (targets.length > MAX_ASSIGN_OPERATIONS) {
			throw publicError(
				'INVALID_INPUT',
				`Fund at most ${String(MAX_ASSIGN_OPERATIONS)} Targets at once.`
			);
		}
		const total = targets.reduce((sum, row) => sum + row.needed, 0);
		const preview = new Map(expectedTargets?.map((row) => [row.categoryId, row.needed]));
		if (
			(expectedTotalCents !== undefined && total !== expectedTotalCents) ||
			(expectedTargets !== undefined &&
				(expectedTargets.length !== targets.length ||
					targets.some(({ categoryId, needed }) => preview.get(categoryId) !== needed)))
		) {
			throw publicError('INVALID_INPUT', 'Targets changed. Review the group and try again.');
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
		throw publicError(
			'INVALID_INPUT',
			`Apply between 1 and ${String(MAX_PLAN_CHANGES)} Category changes at once.`
		);
	}
	const seen = new Set<Id<'categories'>>();
	return changes.map(({ categoryId, amount }) => {
		if (seen.has(categoryId)) {
			throw publicError('INVALID_INPUT', 'Each Category may appear only once.');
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
		throw publicError('INVALID_INPUT', 'Expected assignments must match each changed Category.');
	}
	const changedIds = new Set<Id<'categories'>>(changes.map(({ categoryId }) => categoryId));
	const seen = new Set<Id<'categories'>>();
	return expected.map(({ categoryId, assigned }) => {
		if (seen.has(categoryId) || !changedIds.has(categoryId)) {
			throw publicError('INVALID_INPUT', 'Expected assignments must match each changed Category.');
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
		throw publicError(
			'INVALID_INPUT',
			`Check at most ${String(MAX_PLAN_CHANGES)} expected Categories at once.`
		);
	}
	const seen = new Set<Id<'categories'>>();
	return expectedAvailable.map(({ categoryId, available }) => {
		if (seen.has(categoryId)) {
			throw publicError('INVALID_INPUT', 'Each expected Category may appear only once.');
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
		throw publicError(
			'INVALID_INPUT',
			'Budget changed since this action was prepared. Refresh and try again.'
		);
	}
	for (const item of expectedAvailable ?? []) {
		if (categoryIn(budget, item.categoryId)?.available !== item.available) {
			throw publicError(
				'INVALID_INPUT',
				'Budget changed since this action was prepared. Refresh and try again.'
			);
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
				throw publicError('INVALID_INPUT', 'Assigned amounts changed. Review and try again.');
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
