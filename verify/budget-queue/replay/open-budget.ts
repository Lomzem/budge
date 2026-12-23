import type { FunctionReturnType } from 'convex/server';

import type { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { AssignmentIntent } from '../../../src/lib/shared/domain/money';

type MonthView = FunctionReturnType<typeof api.budget.functions.month>;
type Category = Id<'categories'>;

export interface OpenBudget {
	readonly month: string;
	readonly view: MonthView | undefined;
	readonly shown: MonthView | undefined;
	readonly stale: boolean;
	readonly undoLabel: string | null;
	readonly redoLabel: string | null;
	assignment(
		month: string,
		categoryId: Category
	): {
		readonly amount: number | undefined;
		readonly saving: boolean;
		readonly refused: boolean;
		readonly pending: boolean;
		readonly queued: AssignmentIntent | undefined;
	};
	submitAssignment(
		month: string,
		categoryId: Category,
		intent: AssignmentIntent,
		current: number
	): void;
	restore(month: string, categoryId: Category): void;
	retry(month: string, categoryId: Category): void;
	moveMoney(from: Category, to: Category, amount: number): Promise<unknown>;
	applyPlan(
		rows: { categoryId: Category; amount: number }[],
		options: { label: string }
	): Promise<unknown>;
	undo(): Promise<unknown>;
	redo(): Promise<unknown>;
	next(): void;
	previous(): void;
}
