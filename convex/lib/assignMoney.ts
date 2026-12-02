import { computeBudget } from '../../src/lib/domain/budget';
import { formatCents } from '../../src/lib/domain/money';
import type { Id } from '../_generated/dataModel';
import type { AssignOperation } from './assignOperations';
import {
	categoryIn,
	overspendingOf,
	shortfallOf,
	type BudgetInputs,
	type MonthBudget
} from './budget';
import { MAX_CENTS } from './input';
import { publicError } from './publicError';

type CategoryId = Id<'categories'>;

export type AppliedOperation = AssignOperation<CategoryId> & { amount: number };

export interface UpdatedCategory {
	categoryId: CategoryId;
	assigned: number;
	available: number;
}

export interface FundingPlan {
	changedAssigned: Map<CategoryId, number>;
	readyToAssign: number;
	results: AppliedOperation[];
	updatedCategories: UpdatedCategory[];
}

function assignableAt(inputs: BudgetInputs, text: string, where: string): CategoryId {
	const category = inputs.categories.find((c) => c.id === text);
	if (category === undefined) throw publicError('INVALID_INPUT', `${where} names no Category.`);
	if (category.kind === 'readyToAssign') {
		throw publicError('INVALID_INPUT', `${where} names Ready to Assign, which takes no Assigned.`);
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
			throw publicError(
				'INVALID_INPUT',
				`${where} would take ${name}'s Assigned past $10 billion. Nothing changed.`
			);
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
		throw publicError('INVALID_INPUT', `${refusals.join(' ')} Nothing changed.`);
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
