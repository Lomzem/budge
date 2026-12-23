import { type Infer, v } from 'convex/values';

import {
	type BudgetInput,
	computeBudget,
	isRepeatInterval,
	MAX_REPEAT_MONTHS,
	neededOf
} from '../../src/lib/features/budget/domain/budget';
import { isIsoDate, isIsoMonth, monthOf } from '../../src/lib/shared/domain/date';
import { formatCents, MAX_CENTS } from '../../src/lib/shared/domain/money';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { readCutoverDate, requireCutoverDate } from '../cutover/model';
import { everyRow, type ReadRows } from '../shared/db';
import { publicError } from '../shared/errors';
import { requireCents } from '../shared/input';

export const MAX_ASSIGN_OPERATIONS = 100;

export type AssignOperation<C extends string = string> =
	| { op: 'setAssigned'; categoryId: C; amount: number }
	| { op: 'moveMoney'; fromCategoryId: C; toCategoryId: C; amount: number }
	| { op: 'cover'; categoryId: C; fromCategoryId: C | null }
	| { op: 'assignNeeded'; categoryId: C };

export const targetValidator = v.union(
	v.object({
		kind: v.literal('monthly'),
		amount: v.number(),
		mode: v.union(v.literal('refill'), v.literal('setAside')),

		dueDay: v.optional(v.number())
	}),
	v.object({
		kind: v.literal('byDate'),
		amount: v.number(),
		firstDate: v.string(),
		everyMonths: v.optional(v.number())
	})
);

export type StoredTarget = Infer<typeof targetValidator>;

export function requireTarget(target: StoredTarget): StoredTarget {
	const amount = requireCents(target.amount);
	if (amount <= 0)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_amount',
			field: 'amount',
			meta: { aboveCents: 0 },
			message: 'Enter an amount above zero.'
		});
	if (target.kind === 'monthly') {
		const { dueDay } = target;
		if (dueDay !== undefined && !(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31)) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'out_of_range',
				field: 'dueDay',
				meta: { min: 1, max: 31 },
				message: 'Pick a due day from 1 to 31.'
			});
		}
		return dueDay === undefined
			? { kind: 'monthly', amount, mode: target.mode }
			: { kind: 'monthly', amount, mode: target.mode, dueDay };
	}
	if (!isIsoDate(target.firstDate))
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_date',
			field: 'date',
			message: 'Pick a date.'
		});
	const { everyMonths } = target;
	if (everyMonths !== undefined && !isRepeatInterval(everyMonths)) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'out_of_range',
			field: 'repeatMonths',
			meta: { min: 1, max: MAX_REPEAT_MONTHS },
			message: `Repeat every 1 to ${String(MAX_REPEAT_MONTHS)} months.`
		});
	}
	return everyMonths === undefined
		? { kind: 'byDate', amount, firstDate: target.firstDate }
		: { kind: 'byDate', amount, firstDate: target.firstDate, everyMonths };
}

const monthTotals = { assigned: v.number(), activity: v.number(), available: v.number() };

const categoryStatus = v.union(
	v.literal('funded'),
	v.literal('underfunded'),
	v.literal('overspent'),
	v.literal('empty')
);

const categoryBudget = v.object({
	id: v.id('categories'),
	name: v.string(),
	priorAvailable: v.number(),
	...monthTotals,
	status: categoryStatus,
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
			...monthTotals,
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

export type BudgetRead =
	| 'categoryGroups'
	| 'categories'
	| 'assignments'
	| 'monthlyTotals'
	| 'transactionsAfterToday';

export type BudgetInputs = Omit<
	BudgetInput<Id<'categories'>, Id<'categoryGroups'>, Id<'accounts'>>,
	'assignments'
> & { assignments: readonly Doc<'assignments'>[] };

export async function readBudgetInput(
	ctx: QueryCtx,
	month: string,
	today: string,
	read: ReadRows<BudgetRead> = everyRow
): Promise<BudgetInputs> {
	const groups = await read('categoryGroups', ctx.db.query('categoryGroups'));
	const categories = await read('categories', ctx.db.query('categories'));
	const assignments = await read('assignments', ctx.db.query('assignments'));
	const monthlyTotals = await read('monthlyTotals', ctx.db.query('monthlyTotals'));

	const transactionsAfterToday = [];
	const readyToAssign = categories.filter((c) => c.kind === 'readyToAssign').map((c) => c._id);
	for (const categoryId of [undefined, ...readyToAssign]) {
		const later = ctx.db
			.query('transactions')
			.withIndex('by_category_date', (q) => q.eq('categoryId', categoryId).gt('date', today));
		for (const transaction of await read('transactionsAfterToday', later)) {
			const isTransferSideOrSplit =
				transaction.transferTransactionId !== undefined || transaction.split === true;
			if (isTransferSideOrSplit) continue;
			transactionsAfterToday.push({
				date: transaction.date,
				amount: transaction.amount,
				categoryId: transaction.categoryId ?? null
			});
		}
	}
	for (const categoryId of readyToAssign) {
		const later = ctx.db
			.query('transactionSplits')
			.withIndex('by_category_date', (q) => q.eq('categoryId', categoryId).gt('date', today));
		for (const line of await read('transactionsAfterToday', later)) {
			transactionsAfterToday.push({ date: line.date, amount: line.amount, categoryId });
		}
	}

	return {
		month,
		today,
		cutoverDate: await readCutoverDate(ctx),
		groups: groups.map((g) => ({
			id: g._id,
			name: g.name,
			position: g.position,
			kind: g.kind,
			hidden: g.hidden
		})),
		categories: categories.map((c) => ({
			id: c._id,
			groupId: c.groupId,
			name: c.name,
			position: c.position,
			kind: c.kind,
			hidden: c.hidden,
			target: c.target,
			accountId: c.accountId
		})),
		assignments,
		monthlyTotals,
		transactionsAfterToday
	};
}

export async function readBudget(ctx: QueryCtx, month: string, today: string) {
	return computeBudget(await readBudgetInput(ctx, month, today));
}

type MonthBudget = Awaited<ReturnType<typeof readBudget>>;
type CategoryBudget = MonthBudget['hidden'][number];

export function categoryIn(
	budget: MonthBudget,
	categoryId: Id<'categories'>
): CategoryBudget | undefined {
	return [...budget.groups.flatMap((g) => g.categories), ...budget.hidden].find(
		(c) => c.id === categoryId
	);
}

async function readCategoryBudget(
	ctx: QueryCtx,
	{ month, today, categoryId }: CategoryMonth
): Promise<CategoryBudget | undefined> {
	return categoryIn(await readBudget(ctx, month, today), categoryId);
}

function overspendingOf(category: CategoryBudget | undefined): number {
	return Math.max(0, -(category?.available ?? 0));
}

function shortfallOf(category: CategoryBudget | undefined): number {
	return category === undefined ? 0 : neededOf(category);
}

interface CategoryMonth {
	month: string;
	today: string;
	categoryId: Id<'categories'>;
}

export async function readOverspending(ctx: QueryCtx, at: CategoryMonth) {
	return overspendingOf(await readCategoryBudget(ctx, at));
}

export async function readShortfall(ctx: QueryCtx, at: CategoryMonth) {
	return shortfallOf(await readCategoryBudget(ctx, at));
}

export async function requireBudgetMonth(ctx: QueryCtx, month: string) {
	if (!isIsoMonth(month))
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_date',
			field: 'month',
			message: 'Pick a month.'
		});
	const firstMonth = monthOf(await requireCutoverDate(ctx));
	if (month < firstMonth) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'date_before_cutover',
			field: 'month',
			meta: { min: firstMonth },
			message: 'Budge starts in the cutover month.'
		});
	}
}

export async function requireAssignable(
	ctx: QueryCtx,
	categoryId: Id<'categories'>
): Promise<Doc<'categories'>> {
	const category = await ctx.db.get('categories', categoryId);
	if (category === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'category' });
	if (category.kind === 'readyToAssign') {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'system_managed',
			field: 'category',
			message: 'Ready to Assign takes no Assigned amount.'
		});
	}
	return category;
}

export async function updateAssigned(
	ctx: MutationCtx,
	month: string,
	categoryId: Id<'categories'>,
	change: (assigned: number) => number
): Promise<{ before: number; after: number }> {
	return await writeAssigned(ctx, month, categoryId, (assigned) => requireCents(change(assigned)));
}

async function addAssigned(
	ctx: MutationCtx,
	month: string,
	categoryId: Id<'categories'>,
	amount: number
) {
	await writeAssigned(ctx, month, categoryId, (assigned) => assigned + amount);
}

export async function writeAssigned(
	ctx: MutationCtx,
	month: string,
	categoryId: Id<'categories'>,
	change: (assigned: number) => number,
	existing?: Doc<'assignments'> | null
): Promise<{ before: number; after: number }> {
	const row =
		existing === undefined
			? await ctx.db
					.query('assignments')
					.withIndex('by_month_category', (q) => q.eq('month', month).eq('categoryId', categoryId))
					.unique()
			: existing;
	const before = row?.amount ?? 0;
	const after = change(before);
	if (row === null) {
		if (after !== 0) await ctx.db.insert('assignments', { month, categoryId, amount: after });
	} else if (after === 0) {
		await ctx.db.delete('assignments', row._id);
	} else if (row.amount !== after) {
		await ctx.db.patch('assignments', row._id, { amount: after });
	}
	return { before, after };
}

export async function moveCategoryAssignments(
	ctx: MutationCtx,
	fromCategoryId: Id<'categories'>,
	toCategoryId: Id<'categories'>
) {
	const assignments = ctx.db
		.query('assignments')
		.withIndex('by_category_month', (q) => q.eq('categoryId', fromCategoryId));
	for await (const row of assignments) {
		await ctx.db.delete('assignments', row._id);
		await addAssigned(ctx, row.month, toCategoryId, row.amount);
	}
}

export async function deleteAssignments(ctx: MutationCtx, rows: readonly Doc<'assignments'>[]) {
	for (const row of rows) await ctx.db.delete('assignments', row._id);
}

export async function restoreAssignments(
	ctx: MutationCtx,
	rows: readonly { month: string; categoryId: Id<'categories'>; amount: number }[]
) {
	for (const row of rows) await ctx.db.insert('assignments', row);
}

type CategoryId = Id<'categories'>;

type AppliedOperation = AssignOperation<CategoryId> & { amount: number };

interface UpdatedCategory {
	categoryId: CategoryId;
	assigned: number;
	available: number;
}

interface FundingPlan {
	changedAssigned: Map<CategoryId, number>;
	readyToAssign: number;
	results: AppliedOperation[];
	updatedCategories: UpdatedCategory[];
}

function assignableAt(inputs: BudgetInputs, text: string, where: string): CategoryId {
	const category = inputs.categories.find((c) => c.id === text);
	if (category === undefined)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_found',
			field: 'category',
			message: `${where} names no Category.`
		});
	if (category.kind === 'readyToAssign') {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'system_managed',
			field: 'category',
			message: `${where} names Ready to Assign, which takes no Assigned.`
		});
	}
	return category.id;
}

function namedCategories(results: readonly AppliedOperation[]): CategoryId[] {
	const named = results.flatMap((result) => {
		switch (result.op) {
			case 'moveMoney':
				return [result.fromCategoryId, result.toCategoryId];
			case 'cover':
				return result.fromCategoryId === null
					? [result.categoryId]
					: [result.fromCategoryId, result.categoryId];
			default:
				return [result.categoryId];
		}
	});
	return [...new Set(named)];
}

const lowestAllowed = (amountBefore: number) => Math.min(0, amountBefore);

function paymentCategoryOf(inputs: BudgetInputs): Map<Id<'accounts'>, CategoryId> {
	const paymentCategories = new Map<Id<'accounts'>, CategoryId>();
	for (const category of inputs.categories) {
		if (category.kind === 'creditCardPayment' && category.accountId !== undefined) {
			paymentCategories.set(category.accountId, category.id);
		}
	}
	return paymentCategories;
}

function readyToAssignRefusals(before: MonthBudget, after: MonthBudget): string[] {
	const readyToAssign = after.readyToAssign.amount;
	const floor = lowestAllowed(before.readyToAssign.amount);
	if (readyToAssign >= floor) return [];
	const short = formatCents(floor - readyToAssign);
	return [`Ready to Assign would be ${formatCents(readyToAssign)}, ${short} short.`];
}

interface LoweredCategory {
	delta: number;
	throughMonth: number;
	laterByMonth: Map<string, number>;
}

function loweredCategories(
	inputs: BudgetInputs,
	changedAssigned: ReadonlyMap<CategoryId, number>,
	initial: ReadonlyMap<CategoryId, number>
): Map<CategoryId, LoweredCategory> {
	const lowered = new Map<CategoryId, LoweredCategory>();
	for (const [categoryId, amount] of changedAssigned) {
		const delta = amount - (initial.get(categoryId) ?? 0);
		if (delta < 0) lowered.set(categoryId, { delta, throughMonth: 0, laterByMonth: new Map() });
	}
	if (lowered.size === 0) return lowered;

	const add = (categoryId: CategoryId, month: string, amount: number) => {
		const sums = lowered.get(categoryId);
		if (sums === undefined) return;
		if (month <= inputs.month) sums.throughMonth += amount;
		else sums.laterByMonth.set(month, (sums.laterByMonth.get(month) ?? 0) + amount);
	};
	const paymentCategories = paymentCategoryOf(inputs);
	for (const row of inputs.assignments) add(row.categoryId, row.month, row.amount);
	for (const row of inputs.monthlyTotals) {
		if (row.bucket !== 'uncategorized' && row.bucket !== 'transfer') {
			add(row.bucket, row.month, row.amount);
		}
		const payment = paymentCategories.get(row.accountId);
		if (payment !== undefined) add(payment, row.month, -row.amount);
	}
	return lowered;
}

function availableRefusals(
	inputs: BudgetInputs,
	changedAssigned: ReadonlyMap<CategoryId, number>,
	initial: ReadonlyMap<CategoryId, number>
): string[] {
	const lowered = loweredCategories(inputs, changedAssigned, initial);
	const found: { month: string; text: string }[] = [];
	for (const [categoryId, { delta, throughMonth, laterByMonth }] of lowered) {
		const later = [...laterByMonth].toSorted(([a], [b]) => a.localeCompare(b));
		const changes = [[inputs.month, throughMonth] as const, ...later];
		let availableBefore = 0;
		for (const [month, change] of changes) {
			availableBefore += change;
			const available = availableBefore + delta;
			const floor = lowestAllowed(availableBefore);
			if (available >= floor) continue;
			const name = inputs.categories.find((c) => c.id === categoryId)?.name ?? categoryId;
			const inMonth = month === inputs.month ? '' : ` in ${month}`;
			const short = formatCents(floor - available);
			found.push({
				month,
				text: `${name} would have ${formatCents(available)} Available${inMonth}, ${short} short.`
			});
			break;
		}
	}
	return found.toSorted((a, b) => a.month.localeCompare(b.month)).map(({ text }) => text);
}

export function planFunding(
	inputs: BudgetInputs,
	operations: readonly AssignOperation[]
): FundingPlan {
	const { month } = inputs;
	const otherMonths = inputs.assignments.filter((row) => row.month !== month);
	const initial = new Map(
		inputs.assignments
			.filter((row) => row.month === month)
			.map((row) => [row.categoryId, row.amount])
	);
	const assigned = new Map(initial);
	const add = (categoryId: CategoryId, amount: number) => {
		assigned.set(categoryId, (assigned.get(categoryId) ?? 0) + amount);
	};
	const projectWith = (amounts: ReadonlyMap<CategoryId, number>) =>
		computeBudget({
			...inputs,
			assignments: [
				...otherMonths,
				...Array.from(amounts, ([categoryId, amount]) => ({ month, categoryId, amount }))
			]
		});
	const project = () => projectWith(assigned);

	const apply = (operation: AssignOperation, where: string): AppliedOperation => {
		const at = (field: string) => `${where}.${field}`;
		switch (operation.op) {
			case 'setAssigned': {
				const categoryId = assignableAt(inputs, operation.categoryId, at('categoryId'));
				assigned.set(categoryId, operation.amount);
				return { ...operation, categoryId };
			}
			case 'moveMoney': {
				const fromCategoryId = assignableAt(inputs, operation.fromCategoryId, at('fromCategoryId'));
				const toCategoryId = assignableAt(inputs, operation.toCategoryId, at('toCategoryId'));
				add(fromCategoryId, -operation.amount);
				add(toCategoryId, operation.amount);
				return { ...operation, fromCategoryId, toCategoryId };
			}
			case 'cover': {
				const categoryId = assignableAt(inputs, operation.categoryId, at('categoryId'));
				const fromCategoryId =
					operation.fromCategoryId === null
						? null
						: assignableAt(inputs, operation.fromCategoryId, at('fromCategoryId'));
				const amount = overspendingOf(categoryIn(project(), categoryId));
				if (fromCategoryId !== null) add(fromCategoryId, -amount);
				add(categoryId, amount);
				return { op: 'cover', categoryId, fromCategoryId, amount };
			}
			case 'assignNeeded': {
				const categoryId = assignableAt(inputs, operation.categoryId, at('categoryId'));
				const amount = shortfallOf(categoryIn(project(), categoryId));
				add(categoryId, amount);
				return { op: 'assignNeeded', categoryId, amount };
			}
		}
	};

	const requireStorable = (result: AppliedOperation, where: string) => {
		for (const categoryId of namedCategories([result])) {
			if (Math.abs(assigned.get(categoryId) ?? 0) <= MAX_CENTS) continue;
			const name = inputs.categories.find((c) => c.id === categoryId)?.name ?? categoryId;
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'invalid_amount',
				field: 'assigned',
				meta: { atMostCents: MAX_CENTS },
				message: `${where} would take ${name}'s Assigned past $10 billion. Nothing changed.`
			});
		}
	};

	const results: AppliedOperation[] = [];
	for (const [index, operation] of operations.entries()) {
		const where = `operations[${String(index)}]`;
		const result = apply(operation, where);
		requireStorable(result, where);
		results.push(result);
	}
	const after = project();
	const changedAssigned = new Map(
		[...assigned].filter(([categoryId, amount]) => amount !== (initial.get(categoryId) ?? 0))
	);
	const refusals = [
		...readyToAssignRefusals(projectWith(initial), after),
		...availableRefusals(inputs, changedAssigned, initial)
	];
	if (refusals.length > 0) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'insufficient_funds',
			message: `${refusals.join(' ')} Nothing changed.`
		});
	}
	return {
		changedAssigned,
		readyToAssign: after.readyToAssign.amount,
		results,
		updatedCategories: namedCategories(results).map((categoryId) => {
			const category = categoryIn(after, categoryId);
			return {
				categoryId,
				assigned: category?.assigned ?? 0,
				available: category?.available ?? 0
			};
		})
	};
}
