import type { MutationOptions } from 'convex/browser';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { useConvexClient, useMutation, useQuery, type UseQueryReturn } from 'convex-svelte';
import { createContext, untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { MAX_CENTS } from '$convex/lib/input';
import { attempt } from '$lib/attempt';
import { applyAssignedDelta, neededOf, type BudgetChange } from '$lib/domain/budget';
import { addMonths, localToday, monthOf } from '$lib/domain/dates';
import {
	applyAssignmentIntent,
	composeAssignmentIntent,
	type AssignmentIntent
} from '$lib/domain/money';

export type BudgetView = FunctionReturnType<typeof api.budget.month>;

type Category = BudgetView['hidden'][number];
type Change = BudgetChange<Id<'categories'>>;

function categoryIn(view: BudgetView, id: Id<'categories'>) {
	return [...view.groups.flatMap((group) => group.categories), ...view.hidden].find(
		(row) => row.id === id
	);
}

interface AssignmentEdit {
	amount: number;
	status: 'saving' | 'refused';
}

interface FundingRefusal {
	source: 'table' | 'inspector';
	goal: string;
	message: string;
}

function fundingGoal(row: Category) {
	return JSON.stringify([neededOf(row), row.target?.definition]);
}

export class BudgetMonth {
	readonly #confirmedAssigned = new WeakMap<Category, number>();
	readonly #assignmentEdits = new SvelteMap<string, AssignmentEdit>();
	readonly #fundingRefusals = new SvelteMap<string, FundingRefusal>();
	readonly #pendingBudgetMutations = new SvelteMap<string, number>();
	readonly #queuedAssignments = new SvelteMap<string, AssignmentIntent>();
	readonly #mutationEpoch = new SvelteMap<string, number>();
	readonly #queuedRetries = new SvelteMap<string, ReturnType<typeof setTimeout>>();
	#destroyed = false;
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
	readonly #client = useConvexClient();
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
				this.#destroyed = true;
				clearInterval(timer);
				for (const retry of this.#queuedRetries.values()) clearTimeout(retry);
				this.#queuedRetries.clear();
			};
		});
		$effect(() => {
			const view = this.view;
			if (view === undefined) return;
			untrack(() => {
				const prefix = `${view.month}:`;
				for (const key of [...this.#queuedAssignments.keys()]) {
					if (!key.startsWith(prefix)) continue;
					this.#flushQueued(view.month, key.slice(prefix.length) as Id<'categories'>, key);
				}
			});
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
		return this.#queuedAssignments.get(this.#key(month, categoryId));
	}

	queueAssignment(
		month: string,
		categoryId: Id<'categories'>,
		intent: AssignmentIntent,
		fallback: number
	) {
		const key = this.#key(month, categoryId);
		if (!this.hasPendingBudgetMutation(month, categoryId) && !this.#queuedAssignments.has(key)) {
			const current = this.#savedAssigned(month, categoryId) ?? fallback;
			const next = applyAssignmentIntent(intent, current);
			if (next === undefined) return false;
			void this.setAssigned(month, categoryId, next);
			return true;
		}
		const composed = composeAssignmentIntent(this.#queuedAssignments.get(key), intent);
		if (composed === undefined) return false;
		this.#queuedAssignments.set(key, composed);
		if (!this.hasPendingBudgetMutation(month, categoryId) && composed.kind === 'set') {
			this.#flushQueued(month, categoryId, key);
		}
		return true;
	}

	cancelQueuedAssignment(month: string, categoryId: Id<'categories'>) {
		const key = this.#key(month, categoryId);
		this.#clearQueuedRetry(key);
		this.#queuedAssignments.delete(key);
	}

	#assignedIn(view: BudgetView | undefined, categoryId: Id<'categories'>) {
		if (view === undefined) return undefined;
		const row = categoryIn(view, categoryId);
		return row && (this.#confirmedAssigned.get(row) ?? row.assigned);
	}

	#savedAssigned(month: string, categoryId: Id<'categories'>) {
		const view = this.view;
		return !this.#query.isStale && view?.month === month
			? this.#assignedIn(view, categoryId)
			: undefined;
	}

	discardRefusedAssignment(month: string, categoryId: Id<'categories'>) {
		const key = this.#key(month, categoryId);
		if (this.#assignmentEdits.get(key)?.status === 'refused') this.#assignmentEdits.delete(key);
	}

	#bumpEpoch(keys: readonly string[]) {
		for (const key of keys) {
			this.#fundingRefusals.delete(key);
			this.#mutationEpoch.set(key, (this.#mutationEpoch.get(key) ?? 0) + 1);
		}
	}

	#optimistic(
		month: string,
		change: Change,
		ids: readonly Id<'categories'>[]
	): MutationOptions | undefined {
		const view = this.view;
		if (!view || view.month !== month || this.#query.isStale) return;
		const args = { month, today: this.today };
		const bases = ids.map((id) => ({ id, assigned: this.#assignedIn(view, id) }));
		const conflict = ids.some(
			(id) =>
				this.hasPendingBudgetMutation(month, id) ||
				this.assignmentEdit(month, id)?.status === 'saving'
		);
		return {
			optimisticUpdate: (store) => {
				const current = store.getQuery(api.budget.month, args);
				if (!current || current.month !== month) return;
				if (conflict) {
					if (change.kind !== 'setAssigned') return;
					const row = categoryIn(current, change.categoryId);
					const amount = row && this.#confirmedAssigned.get(row);
					if (amount === undefined) return;
					const restored = applyAssignedDelta(current, args.today, { ...change, amount });
					if (restored) store.setQuery(api.budget.month, args, restored);
					return;
				}
				if (bases.some(({ id, assigned }) => categoryIn(current, id)?.assigned !== assigned))
					return;
				const next = applyAssignedDelta(current, args.today, change);
				if (!next) return;
				for (const { id, assigned } of bases) {
					const row = categoryIn(next, id);
					if (!row || assigned === undefined || row.assigned > MAX_CENTS) return;
					this.#confirmedAssigned.set(row, assigned);
				}
				store.setQuery(api.budget.month, args, next);
			}
		};
	}

	async setAssigned(month: string, categoryId: Id<'categories'>, amount: number) {
		if (this.hasPendingBudgetMutation(month, categoryId)) return;
		const key = this.#key(month, categoryId);
		this.#clearQueuedRetry(key);
		this.#queuedAssignments.delete(key);
		this.#bumpEpoch([key]);
		const args = { month, categoryId, amount };
		const options = this.#optimistic(month, { kind: 'setAssigned', ...args }, [categoryId]);
		const edit: AssignmentEdit = { amount, status: 'saving' };
		this.#assignmentEdits.set(key, edit);
		const saved = await attempt(() => this.#setAssigned(args, options));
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

	#resolveAmount(queued: AssignmentIntent, current: number | undefined) {
		if (queued.kind === 'set') return queued.amount;
		return current === undefined ? undefined : applyAssignmentIntent(queued, current);
	}

	#applyQueued(
		month: string,
		categoryId: Id<'categories'>,
		key: string,
		queued: AssignmentIntent,
		current: number | undefined
	) {
		const next = this.#resolveAmount(queued, current);
		if (next === undefined) return;
		const stillRefused = this.#assignmentEdits.get(key)?.status === 'refused';
		if (current !== undefined && stillRefused && next === current) {
			this.#assignmentEdits.delete(key);
			return;
		}
		if (current === undefined || next !== current || stillRefused) {
			void this.setAssigned(month, categoryId, next);
		}
	}

	#clearQueuedRetry(key: string) {
		const timer = this.#queuedRetries.get(key);
		if (timer === undefined) return;
		clearTimeout(timer);
		this.#queuedRetries.delete(key);
	}

	#scheduleQueuedRetry(
		month: string,
		categoryId: Id<'categories'>,
		key: string,
		attemptCount: number
	) {
		if (this.#destroyed) return;
		this.#clearQueuedRetry(key);
		const delay = Math.min(1_000 * 2 ** attemptCount, 10_000);
		this.#queuedRetries.set(
			key,
			setTimeout(() => {
				this.#queuedRetries.delete(key);
				this.#flushQueued(month, categoryId, key, attemptCount);
			}, delay)
		);
	}

	async #resolveOffMonthQueued(
		month: string,
		categoryId: Id<'categories'>,
		key: string,
		attemptCount = 0
	) {
		const epoch = this.#mutationEpoch.get(key) ?? 0;
		this.#adjustPending([key], 1);
		const found = await attempt(() =>
			this.#client.query(api.budget.month, { month, today: this.today })
		);
		this.#adjustPending([key], -1);
		if (this.#destroyed || this.hasPendingBudgetMutation(month, categoryId)) return;
		const latest = this.#queuedAssignments.get(key);
		if (latest === undefined) return;
		if ((this.#mutationEpoch.get(key) ?? 0) !== epoch) {
			this.#flushQueued(month, categoryId, key);
			return;
		}
		if (!found.ok) {
			if (this.#savedAssigned(month, categoryId) !== undefined || latest.kind === 'set') {
				this.#flushQueued(month, categoryId, key);
			} else {
				this.#scheduleQueuedRetry(month, categoryId, key, attemptCount + 1);
			}
			return;
		}
		this.#queuedAssignments.delete(key);
		const current =
			this.#savedAssigned(month, categoryId) ?? this.#assignedIn(found.value, categoryId);
		if (current === undefined && latest.kind === 'delta') return;
		this.#applyQueued(month, categoryId, key, latest, current);
	}

	#flushQueued(month: string, categoryId: Id<'categories'>, key: string, attemptCount = 0) {
		if (this.#destroyed || this.hasPendingBudgetMutation(month, categoryId)) return;
		this.#clearQueuedRetry(key);
		const queued = this.#queuedAssignments.get(key);
		if (queued === undefined) return;
		const current = this.#savedAssigned(month, categoryId);
		if (queued.kind === 'delta' && current === undefined) {
			void this.#resolveOffMonthQueued(month, categoryId, key, attemptCount);
			return;
		}
		this.#queuedAssignments.delete(key);
		this.#applyQueued(month, categoryId, key, queued, current);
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
		change: Change,
		run: (options: MutationOptions | undefined) => Promise<T>,
		changed: (result: T) => boolean = () => true
	) {
		const categoryIds =
			change.kind === 'moveMoney'
				? [change.fromCategoryId, change.toCategoryId]
				: [change.categoryId];
		const options = this.#optimistic(month, change, categoryIds);
		const entries = categoryIds
			.filter((id, index) => categoryIds.indexOf(id) === index)
			.map((categoryId) => {
				const key = this.#key(month, categoryId);
				const current = this.#assignmentEdits.get(key);
				return { categoryId, key, prior: current?.status === 'refused' ? current : undefined };
			});
		const keys = entries.map((entry) => entry.key);
		this.#bumpEpoch(keys);
		this.#adjustPending(keys, 1);
		let succeeded = false;
		let value!: T;
		return await Promise.resolve()
			.then(() => run(options))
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
		const args = { month, fromCategoryId, toCategoryId, amount };
		await this.#runBudgetMutation(month, { kind: 'moveMoney', ...args }, (options) =>
			this.#moveMoney(args, options)
		);
	}

	async cover(categoryId: Id<'categories'>) {
		const month = this.month;
		return await this.#runBudgetMutation(
			month,
			{ kind: 'cover', categoryId },
			(options) => this.#cover({ month, categoryId }, options),
			(covered) => covered > 0
		);
	}

	fundingError(categoryId: Id<'categories'>, source: FundingRefusal['source']) {
		const refusal = this.#fundingRefusals.get(this.#key(this.month, categoryId));
		if (refusal?.source !== source || !this.view) return;
		const row = categoryIn(this.view, categoryId);
		if (row && fundingGoal(row) === refusal.goal) return refusal.message;
	}

	async assignNeeded(categoryId: Id<'categories'>, source: FundingRefusal['source']) {
		const month = this.month;
		if (!this.view || this.hasPendingBudgetMutation(month, categoryId)) return;
		const row = categoryIn(this.view, categoryId);
		if (!row || neededOf(row) <= 0) return;
		const key = this.#key(month, categoryId);
		const saving = this.#runBudgetMutation(
			month,
			{ kind: 'assignNeeded', categoryId },
			(options) => this.#assignNeeded({ month, categoryId }, options),
			(assigned) => assigned > 0
		);
		const epoch = this.#mutationEpoch.get(key);
		const assigned = await attempt(() => saving);
		if (this.#mutationEpoch.get(key) !== epoch || this.month !== month) return;
		if (assigned.ok) return assigned.value;
		this.#fundingRefusals.set(key, {
			source,
			goal: fundingGoal(row),
			message: assigned.error?.message ?? "Budge couldn't assign the money. Try again."
		});
	}

	async setTarget(
		categoryId: Id<'categories'>,
		target: FunctionArgs<typeof api.categories.setTarget>['target']
	) {
		await this.#setTarget({ categoryId, target });
		for (const key of this.#fundingRefusals.keys()) {
			if (key.endsWith(`:${categoryId}`)) this.#fundingRefusals.delete(key);
		}
	}
}

export const [getBudgetMonth, setBudgetMonth] = createContext<BudgetMonth>();
