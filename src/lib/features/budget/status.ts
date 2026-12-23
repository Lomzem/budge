import type { BudgetView } from './budget.svelte';
import { formatDate, ordinal } from '$lib/shared/domain/date';
import { formatCents } from '$lib/shared/domain/money';

type CategoryBudget = BudgetView['groups'][number]['categories'][number];
export type TargetProgress = NonNullable<CategoryBudget['target']>;
export type TargetDefinition = TargetProgress['definition'];

export function availableStatus(
	category: Pick<CategoryBudget, 'status' | 'available' | 'target' | 'payment'>
):
	| { class: 'text-funded' | 'text-warning'; text?: never }
	| { class: 'text-destructive' | 'text-warning'; text: string }
	| undefined {
	if (category.status === 'overspent')
		return {
			text: `Overspent by ${formatCents(-category.available)}`,
			class: 'text-destructive'
		};
	const uncovered = category.payment?.uncovered ?? 0;
	if (uncovered > 0) return { text: 'Unfunded debt', class: 'text-warning' };
	const waiting = category.payment?.waitingOn.reduce((sum, item) => sum + item.amount, 0) ?? 0;
	if (waiting > 0) return { text: `Waiting ${formatCents(waiting)}`, class: 'text-warning' };
	if (category.status === 'underfunded') return { class: 'text-warning' };
	return category.status === 'funded' ? { class: 'text-funded' } : undefined;
}

export function describeTarget(target: TargetProgress): string {
	const { definition } = target;
	const amount = formatCents(definition.amount);
	if (definition.kind === 'monthly') {
		const what = definition.mode === 'refill' ? `Refill to ${amount} monthly` : `${amount} monthly`;
		return definition.dueDay === undefined ? what : `${what}, due ${ordinal(definition.dueDay)}`;
	}
	const by = `Goal: ${amount} by ${formatDate(target.dueDate ?? definition.firstDate)}`;
	const every = definition.everyMonths;
	if (every === undefined) return by;
	return every === 1 ? `${by}, monthly` : `${by}, every ${String(every)} months`;
}
