import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { useMutation, useQuery, type UseQueryReturn } from 'convex-svelte';
import { createContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { attempt } from '$lib/attempt';
import { addMonths, localToday, monthOf } from '$lib/domain/dates';

export type BudgetView = FunctionReturnType<typeof api.budget.month>;

interface AssignmentEdit {
	amount: number;
	status: 'saving' | 'refused';
}

export class BudgetMonth {
	readonly #assignmentEdits = new SvelteMap<string, AssignmentEdit>();
	readonly hasRefusedAssignmentEdits = $derived.by(() => {
		const view = this.shown;
		return (
			view !== undefined &&
			[...view.groups.flatMap((group) => group.categories), ...view.hidden].some(
				(category) => this.assignmentEdit(view.month, category.id)?.status === 'refused'
			)
		);
	});

	month = $state('');

	today = $state(localToday());
	readonly #query: UseQueryReturn<typeof api.budget.month>;
	readonly #setAssigned = useMutation(api.budget.setAssigned);
	readonly #moveMoney = useMutation(api.budget.moveMoney);
	readonly #cover = useMutation(api.budget.cover);
	readonly #assignNeeded = useMutation(api.budget.assignNeeded);
	readonly #setTarget = useMutation(api.categories.setTarget);

	readonly view: BudgetView | undefined = $derived.by(() => {
		const data = this.#query.data;
		return data?.month === this.month ? data : undefined;
	});

	readonly shown: BudgetView | undefined = $derived.by(() => this.#query.data);
	readonly stale = $derived.by(() => this.view === undefined && this.shown !== undefined);
	readonly readyToAssign = $derived.by(() => this.#query.data?.readyToAssign);
	readonly error = $derived.by(() => this.#query.error);
	readonly settled = $derived.by(() => this.shown !== undefined || this.error !== undefined);

	readonly firstMonth = $derived.by(() => this.#query.data?.firstMonth ?? null);

	readonly canGoBack = $derived.by(() => {
		const first = this.firstMonth;
		return first !== null && this.month > first;
	});

	constructor(enabled: () => boolean, linkedMonth?: string) {
		this.month = linkedMonth ?? monthOf(localToday());
		this.#query = useQuery(
			api.budget.month,
			() => (enabled() ? { month: this.month, today: this.today } : 'skip'),
			{ keepPreviousData: true }
		);
		$effect(() => {
			const timer = setInterval(() => {
				this.refreshToday();
			}, 60_000);
			return () => {
				clearInterval(timer);
			};
		});
	}

	previous() {
		if (this.canGoBack) this.month = addMonths(this.month, -1);
	}

	next() {
		this.month = addMonths(this.month, 1);
	}

	goTo(month: string) {
		const first = this.firstMonth;
		this.month = first !== null && month < first ? first : month;
	}

	readonly onThisMonth = $derived.by(() => this.month === monthOf(this.today));

	thisMonth() {
		this.month = monthOf(this.today);
	}

	refreshToday() {
		this.today = localToday();
	}

	assignmentEdit(month: string, categoryId: Id<'categories'>) {
		return this.#assignmentEdits.get(`${month}:${categoryId}`);
	}

	discardRefusedAssignment(month: string, categoryId: Id<'categories'>) {
		const key = `${month}:${categoryId}`;
		if (this.#assignmentEdits.get(key)?.status === 'refused') this.#assignmentEdits.delete(key);
	}

	async setAssigned(month: string, categoryId: Id<'categories'>, amount: number) {
		const key = `${month}:${categoryId}`;
		const edit: AssignmentEdit = { amount, status: 'saving' };
		this.#assignmentEdits.set(key, edit);
		const saved = await attempt(() => this.#setAssigned({ month, categoryId, amount }));
		if (this.#assignmentEdits.get(key) !== edit) return;
		if (saved.ok) this.#assignmentEdits.delete(key);
		else this.#assignmentEdits.set(key, { amount, status: 'refused' });
	}

	async moveMoney(
		fromCategoryId: Id<'categories'>,
		toCategoryId: Id<'categories'>,
		amount: number
	) {
		const month = this.month;
		await this.#moveMoney({ month, fromCategoryId, toCategoryId, amount });
		this.discardRefusedAssignment(month, fromCategoryId);
		this.discardRefusedAssignment(month, toCategoryId);
	}

	async cover(categoryId: Id<'categories'>) {
		const month = this.month;
		const covered = await this.#cover({ month, categoryId });
		this.discardRefusedAssignment(month, categoryId);
		return covered;
	}

	async assignNeeded(categoryId: Id<'categories'>) {
		const month = this.month;
		const assigned = await this.#assignNeeded({ month, categoryId });
		this.discardRefusedAssignment(month, categoryId);
		return assigned;
	}

	async setTarget(
		categoryId: Id<'categories'>,
		target: FunctionArgs<typeof api.categories.setTarget>['target']
	) {
		await this.#setTarget({ categoryId, target });
	}
}

export const [getBudgetMonth, setBudgetMonth] = createContext<BudgetMonth>();
