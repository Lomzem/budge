import { v } from 'convex/values';

import { computeBudget } from '../src/lib/domain/budget';
import { isIsoDate, isIsoMonth } from '../src/lib/domain/dates';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type MutationCtx } from './_generated/server';
import { MAX_ASSIGN_OPERATIONS } from './lib/agentLimits';
import { planFunding } from './lib/assignMoney';
import {
	overspendingOf,
	readBudget,
	readBudgetInput,
	readCategoryBudget,
	requireAssignable,
	requireBudgetMonth,
	shortfallOf,
	updateAssigned
} from './lib/budget';
import { requireCents, requireTodaySomewhere } from './lib/input';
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

export const setAssigned = mutation({
	args: { month: v.string(), categoryId: v.id('categories'), amount: v.number() },
	returns: v.null(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		const amount = requireCents(args.amount);
		await requireBudgetMonth(ctx, args.month);
		await requireAssignable(ctx, args.categoryId);
		await updateAssigned(ctx, args.month, args.categoryId, () => amount);
		return null;
	}
});

export const moveMoney = mutation({
	args: {
		month: v.string(),
		fromCategoryId: v.id('categories'),
		toCategoryId: v.id('categories'),
		amount: v.number()
	},
	returns: v.null(),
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
		await updateAssigned(ctx, args.month, args.fromCategoryId, (assigned) => assigned - amount);
		await updateAssigned(ctx, args.month, args.toCategoryId, (assigned) => assigned + amount);
		return null;
	}
});

export const cover = mutation({
	args: { month: v.string(), categoryId: v.id('categories') },
	returns: v.number(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await requireBudgetMonth(ctx, args.month);
		await requireAssignable(ctx, args.categoryId);
		const shortfall = overspendingOf(
			await readCategoryBudget(ctx, { ...args, today: serverToday() })
		);
		if (shortfall > 0) {
			await updateAssigned(ctx, args.month, args.categoryId, (assigned) => assigned + shortfall);
		}
		return shortfall;
	}
});

export const assignNeeded = mutation({
	args: { month: v.string(), categoryId: v.id('categories') },
	returns: v.number(),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await requireBudgetMonth(ctx, args.month);
		await requireAssignable(ctx, args.categoryId);
		const needed = shortfallOf(await readCategoryBudget(ctx, { ...args, today: serverToday() }));
		if (needed > 0) {
			await updateAssigned(ctx, args.month, args.categoryId, (assigned) => assigned + needed);
		}
		return needed;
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
	returns: v.number(),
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
		if (total === 0) return 0;
		const plan = planFunding(
			inputs,
			targets.map(({ categoryId, assigned, needed }) => ({
				op: 'setAssigned',
				categoryId,
				amount: assigned + needed
			}))
		);
		for (const [categoryId, amount] of plan.changedAssigned) {
			await updateAssigned(ctx, month, categoryId, () => amount);
		}
		return total;
	}
});

const MAX_PLAN_CHANGES = 200;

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

async function writeAssignmentRow(
	ctx: MutationCtx,
	month: string,
	categoryId: Id<'categories'>,
	existing: Doc<'assignments'> | null,
	amount: number
) {
	if (existing === null) {
		if (amount !== 0) await ctx.db.insert('assignments', { month, categoryId, amount });
		return;
	}
	if (amount === 0) {
		await ctx.db.delete('assignments', existing._id);
		return;
	}
	if (existing.amount !== amount) {
		await ctx.db.patch('assignments', existing._id, { amount });
	}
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
	expected: readonly { categoryId: Id<'categories'>; assigned: number }[] | undefined
): { categoryId: Id<'categories'>; assigned: number }[] | undefined {
	if (expected === undefined) return undefined;
	if (expected.length > MAX_PLAN_CHANGES) {
		throw publicError(
			'INVALID_INPUT',
			`Check at most ${String(MAX_PLAN_CHANGES)} expected Categories at once.`
		);
	}
	const seen = new Set<Id<'categories'>>();
	return expected.map(({ categoryId, assigned }) => {
		if (seen.has(categoryId)) {
			throw publicError('INVALID_INPUT', 'Each expected Category may appear only once.');
		}
		seen.add(categoryId);
		return { categoryId, assigned: requireCents(assigned) };
	});
}

export const applyPlan = mutation({
	args: {
		month: v.string(),
		changes: v.array(v.object({ categoryId: v.id('categories'), amount: v.number() })),
		expected: v.optional(
			v.array(v.object({ categoryId: v.id('categories'), assigned: v.number() }))
		)
	},
	returns: v.object({
		month: v.string(),
		applied: v.array(
			v.object({
				categoryId: v.id('categories'),
				before: v.number(),
				after: v.number()
			})
		)
	}),
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		await requireBudgetMonth(ctx, args.month);
		const changes = validatePlanChanges(args.changes);
		const expected = validateExpectedAssignments(args.expected);
		await Promise.all(changes.map(({ categoryId }) => requireAssignable(ctx, categoryId)));
		const allIds = new Set<Id<'categories'>>(changes.map(({ categoryId }) => categoryId));
		for (const item of expected ?? []) allIds.add(item.categoryId);
		const existing = await readExistingAssignments(ctx, args.month, [...allIds]);
		for (const item of expected ?? []) {
			const stored = existing.get(item.categoryId)?.amount ?? 0;
			if (stored !== item.assigned) {
				throw publicError('INVALID_INPUT', 'Assigned amounts changed. Review and try again.');
			}
		}
		const applied: { categoryId: Id<'categories'>; before: number; after: number }[] = [];
		for (const { categoryId, amount } of changes) {
			const row = existing.get(categoryId) ?? null;
			const before = row?.amount ?? 0;
			await writeAssignmentRow(ctx, args.month, categoryId, row, amount);
			applied.push({ categoryId, before, after: amount });
		}
		return { month: args.month, applied };
	}
});
