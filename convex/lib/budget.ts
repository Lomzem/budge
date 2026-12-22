import {
	computeBudget,
	neededOf,
	type BudgetInput
} from '../../src/lib/features/budget/domain/budget';
import { isIsoMonth, monthOf } from '../../src/lib/shared/domain/date';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { requireCents } from './input';
import { publicError } from './publicError';
import { everyRow, type ReadRows } from './readLimits';
import { readCutoverDate, requireCutoverDate } from './settings';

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

export type MonthBudget = Awaited<ReturnType<typeof readBudget>>;
type CategoryBudget = MonthBudget['hidden'][number];

export function categoryIn(
	budget: MonthBudget,
	categoryId: Id<'categories'>
): CategoryBudget | undefined {
	return [...budget.groups.flatMap((g) => g.categories), ...budget.hidden].find(
		(c) => c.id === categoryId
	);
}

export async function readCategoryBudget(
	ctx: QueryCtx,
	{ month, today, categoryId }: { month: string; today: string; categoryId: Id<'categories'> }
): Promise<CategoryBudget | undefined> {
	return categoryIn(await readBudget(ctx, month, today), categoryId);
}

export function overspendingOf(category: CategoryBudget | undefined): number {
	return Math.max(0, -(category?.available ?? 0));
}

export function shortfallOf(category: CategoryBudget | undefined): number {
	return category === undefined ? 0 : neededOf(category);
}

export async function requireBudgetMonth(ctx: QueryCtx, month: string) {
	if (!isIsoMonth(month)) throw publicError('INVALID_INPUT', 'Pick a month.');
	if (month < monthOf(await requireCutoverDate(ctx))) {
		throw publicError('INVALID_INPUT', 'Budge starts in the cutover month.');
	}
}

export async function requireAssignable(
	ctx: QueryCtx,
	categoryId: Id<'categories'>
): Promise<Doc<'categories'>> {
	const category = await ctx.db.get('categories', categoryId);
	if (category === null) throw publicError('NOT_FOUND');
	if (category.kind === 'readyToAssign') {
		throw publicError('INVALID_INPUT', 'Ready to Assign takes no Assigned amount.');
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

export async function addAssigned(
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
