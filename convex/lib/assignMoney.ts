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

function monthsFrom(inputs: BudgetInputs): string[] {
	const later = [...inputs.assignments, ...inputs.monthlyTotals]
		.map((row) => row.month)
		.filter((month) => month > inputs.month);
	return [inputs.month, ...new Set(later)].toSorted();
}

function guardrailRefusals(
	inputs: BudgetInputs,
	budgetsIn: (month: string) => { before: MonthBudget; after: MonthBudget },
	changed: Iterable<CategoryId>
): string[] {
	const found: string[] = [];
	const lowestAllowed = (amountBefore: number) => Math.min(0, amountBefore);
	const { before, after } = budgetsIn(inputs.month);
	const readyToAssign = after.readyToAssign.amount;
	const readyToAssignFloor = lowestAllowed(before.readyToAssign.amount);
	if (readyToAssign < readyToAssignFloor) {
		const short = formatCents(readyToAssignFloor - readyToAssign);
		found.push(`Ready to Assign would be ${formatCents(readyToAssign)}, ${short} short.`);
	}
	const unrefused = new Set(changed);
	for (const month of monthsFrom(inputs)) {
		const { before, after } = budgetsIn(month);
		const inMonth = month === inputs.month ? '' : ` in ${month}`;
		for (const categoryId of unrefused) {
			const category = categoryIn(after, categoryId);
			const available = category?.available ?? 0;
			const availableFloor = lowestAllowed(categoryIn(before, categoryId)?.available ?? 0);
			if (available >= availableFloor) continue;
			const short = formatCents(availableFloor - available);
			found.push(
				`${category?.name ?? categoryId} would have ${formatCents(available)} Available${inMonth}, ${short} short.`
			);
			unrefused.delete(categoryId);
		}
	}
	return found;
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
	const projectWith = (amounts: ReadonlyMap<CategoryId, number>, viewed = month) =>
		computeBudget({
			...inputs,
			month: viewed,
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
	const refusals = guardrailRefusals(
		inputs,
		(viewed) => ({ before: projectWith(initial, viewed), after: projectWith(assigned, viewed) }),
		changedAssigned.keys()
	);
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
