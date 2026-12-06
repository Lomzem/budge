import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { useMutation, useQuery, type UseQueryReturn } from 'convex-svelte';
import { createContext } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { attempt } from '$lib/attempt';
import { addMonths, localToday, monthOf } from '$lib/domain/dates';
import { parseAssigned } from '$lib/domain/money';

export type BudgetView = FunctionReturnType<typeof api.budget.month>;

interface AssignmentEdit {
	amount: number;
	status: 'saving' | 'refused';
}

interface QueuedAssignment {
	draft: string;
	fallback: number;
}

export class BudgetMonth {
	readonly #assignmentEdits = new SvelteMap<string, AssignmentEdit>();
	readonly #pendingBudgetMutations = new SvelteMap<string, number>();
	readonly #queuedAssignments = new SvelteMap<string, QueuedAssignment>();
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

	#key(month: string, categoryId: Id<'categories'>) {
		return `${month}:${categoryId}`;
	}

	assignmentEdit(month: string, categoryId: Id<'categories'>) {
		return this.#assignmentEdits.get(this.#key(month, categoryId));
	}

	hasPendingBudgetMutation(month: string, categoryId: Id<'categories'>) {
		return (this.#pendingBudgetMutations.get(this.#key(month, categoryId)) ?? 0) > 0;
	}

	queuedAssignment(month: string, categoryId: Id<'categories'>) {
		return this.#queuedAssignments.get(this.#key(month, categoryId))?.draft;
	}

	queueAssignment(month: string, categoryId: Id<'categories'>, draft: string, fallback: number) {
		if (!this.hasPendingBudgetMutation(month, categoryId)) {
			const next = parseAssigned(draft, fallback);
			if (next !== undefined) void this.setAssigned(month, categoryId, next);
			return;
		}
		this.#queuedAssignments.set(this.#key(month, categoryId), { draft, fallback });
	}

	cancelQueuedAssignment(month: string, categoryId: Id<'categories'>) {
		this.#queuedAssignments.delete(this.#key(month, categoryId));
	}

	#savedAssigned(month: string, categoryId: Id<'categories'>) {
		const view = this.shown;
		if (view?.month !== month) return undefined;
		return [...view.groups.flatMap((group) => group.categories), ...view.hidden].find(
			(category) => category.id === categoryId
		)?.assigned;
	}

	discardRefusedAssignment(month: string, categoryId: Id<'categories'>) {
		const key = this.#key(month, categoryId);
		if (this.#assignmentEdits.get(key)?.status === 'refused') this.#assignmentEdits.delete(key);
	}

	async setAssigned(month: string, categoryId: Id<'categories'>, amount: number) {
		if (this.hasPendingBudgetMutation(month, categoryId)) return;
		const key = this.#key(month, categoryId);
		const edit: AssignmentEdit = { amount, status: 'saving' };
		this.#assignmentEdits.set(key, edit);
		const saved = await attempt(() => this.#setAssigned({ month, categoryId, amount }));
		if (this.#assignmentEdits.get(key) !== edit) return;
		if (saved.ok) this.#assignmentEdits.delete(key);
		else this.#assignmentEdits.set(key, { amount, status: 'refused' });
	}

	#adjustPending(keys: readonly string[], delta: 1 | -1) {
		for (const key of keys) {
			const next = (this.#pendingBudgetMutations.get(key) ?? 0) + delta;
			if (next <= 0) this.#pendingBudgetMutations.delete(key);
			else this.#pendingBudgetMutations.set(key, next);
		}
	}

	#flushQueued(month: string, categoryId: Id<'categories'>, key: string) {
		if (this.hasPendingBudgetMutation(month, categoryId)) return;
		const queued = this.#queuedAssignments.get(key);
		if (queued === undefined) return;
		this.#queuedAssignments.delete(key);
		const current = this.#savedAssigned(month, categoryId) ?? queued.fallback;
		const next = parseAssigned(queued.draft, current);
		if (next === undefined) return;
		const stillRefused = this.#assignmentEdits.get(key)?.status === 'refused';
		if (stillRefused && next === current) this.#assignmentEdits.delete(key);
		else if (next !== current || stillRefused) void this.setAssigned(month, categoryId, next);
	}

	#clearPriorRefusals(entries: readonly { key: string; prior: AssignmentEdit | undefined }[]) {
		for (const { key, prior } of entries) {
			if (prior !== undefined && this.#assignmentEdits.get(key) === prior) {
				this.#assignmentEdits.delete(key);
			}
		}
	}

	async #runBudgetMutation<T>(
		month: string,
		categoryIds: readonly Id<'categories'>[],
		run: () => Promise<T>,
		changed: (result: T) => boolean = () => true
	) {
		const entries = categoryIds
			.filter((id, index) => categoryIds.indexOf(id) === index)
			.map((categoryId) => {
				const key = this.#key(month, categoryId);
				const current = this.#assignmentEdits.get(key);
				return { categoryId, key, prior: current?.status === 'refused' ? current : undefined };
			});
		const keys = entries.map((entry) => entry.key);
		this.#adjustPending(keys, 1);
		let succeeded = false;
		let value!: T;
		return await Promise.resolve()
			.then(run)
			.then((result) => {
				succeeded = true;
				value = result;
				return result;
			})
			.finally(() => {
				this.#adjustPending(keys, -1);
				if (succeeded && changed(value)) this.#clearPriorRefusals(entries);
				for (const { categoryId, key } of entries) this.#flushQueued(month, categoryId, key);
			});
	}

	async moveMoney(
		fromCategoryId: Id<'categories'>,
		toCategoryId: Id<'categories'>,
		amount: number
	) {
		const month = this.month;
		await this.#runBudgetMutation(month, [fromCategoryId, toCategoryId], () =>
			this.#moveMoney({ month, fromCategoryId, toCategoryId, amount })
		);
	}

	async cover(categoryId: Id<'categories'>) {
		const month = this.month;
		return await this.#runBudgetMutation(
			month,
			[categoryId],
			() => this.#cover({ month, categoryId }),
			(covered) => covered > 0
		);
	}

	async assignNeeded(categoryId: Id<'categories'>) {
		const month = this.month;
		return await this.#runBudgetMutation(
			month,
			[categoryId],
			() => this.#assignNeeded({ month, categoryId }),
			(assigned) => assigned > 0
		);
	}

	async setTarget(
		categoryId: Id<'categories'>,
		target: FunctionArgs<typeof api.categories.setTarget>['target']
	) {
		await this.#setTarget({ categoryId, target });
	}
}

export const [getBudgetMonth, setBudgetMonth] = createContext<BudgetMonth>();
