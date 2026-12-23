import { useQuery, type UseQueryReturn } from 'convex-svelte';
import { createContext } from 'svelte';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { monthOf } from '$lib/shared/domain/date';

import type { BudgetMonth } from './budget.svelte';

export interface AvailableNow {
	of(id: Id<'categories'>): number | undefined;
	readonly uncategorizedCount: number;
}

export class CurrentMonthAvailable implements AvailableNow {
	readonly #query: UseQueryReturn<typeof api.budget.functions.month>;
	readonly #cents: ReadonlyMap<Id<'categories'>, number> = $derived.by(() => {
		const view = this.#query.data;
		if (view === undefined) return new Map();
		const categories = [...view.groups.flatMap((group) => group.categories), ...view.hidden];
		return new Map(categories.map(({ id, available }) => [id, available]));
	});

	constructor(budget: Pick<BudgetMonth, 'today'>) {
		this.#query = useQuery(
			api.budget.functions.month,
			() => ({ month: monthOf(budget.today), today: budget.today }),
			{ keepPreviousData: true }
		);
	}

	of(id: Id<'categories'>) {
		return this.#cents.get(id);
	}

	get uncategorizedCount() {
		return this.#query.data?.uncategorizedCount ?? 0;
	}
}

export const [getAvailableNow, setAvailableNow] = createContext<AvailableNow>();
