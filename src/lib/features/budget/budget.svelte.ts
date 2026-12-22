import type { MutationOptions } from 'convex/browser';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { useConvexClient, useMutation, useQuery, type UseQueryReturn } from 'convex-svelte';
import { createContext } from 'svelte';
import { on } from 'svelte/events';
import { SvelteMap } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { attempt, type CallError } from '$lib/shared/attempt';
import {
	applyAssignedBatch,
	applyAssignedDelta,
	neededOf,
	type BudgetChange
} from './domain/budget';
import { MAX_PLAN_CHANGES } from './domain/budgetPlan';
import { addMonths, localToday, monthOf } from '$lib/shared/domain/date';
import {
	applyAssignmentIntent,
	composeAssignmentIntent,
	MAX_CENTS,
	type AssignmentIntent
} from '$lib/shared/domain/money';
import { errorLabel } from '$lib/shared/errorLabel';

export type BudgetView = FunctionReturnType<typeof api.budget.functions.month>;

interface UndoEntry {
	readonly categoryId: Id<'categories'>;
	readonly before: number;
	readonly after: number;
}

interface BudgetUndoRecord {
	readonly id: number;
	readonly label: string;
	readonly month: string;
	readonly entries: readonly UndoEntry[];
	readonly showNotice: boolean;
}

interface UndoNotice {
	readonly label: string;
	readonly count: number;
}

interface ApplyPlanOptions {
	readonly label: string;
	readonly month?: string;
	readonly expected?: readonly { categoryId: Id<'categories'>; assigned: number }[];
	readonly expectedAvailable?: readonly { categoryId: Id<'categories'>; available: number }[];
	readonly expectedReadyToAssign?: number;
}

const MAX_UNDO_HISTORY = 50;

type Category = BudgetView['hidden'][number];
type Change = BudgetChange<Id<'categories'>>;

function categoryIn(view: BudgetView, id: Id<'categories'>) {
	return [...view.groups.flatMap((group) => group.categories), ...view.hidden].find(
		(row) => row.id === id
	);
}

function uniqueCategoryIds(ids: readonly Id<'categories'>[]): Id<'categories'>[] {
	return [...new Set(ids)];
}

function adjustCount(counts: SvelteMap<string, number>, key: string, delta: 1 | -1) {
	const next = (counts.get(key) ?? 0) + delta;
	if (next <= 0) counts.delete(key);
	else counts.set(key, next);
}

interface AssignmentEdit {
	amount: number;
	status: 'saving' | 'refused';
}

export interface AssignmentState {
	readonly amount: number | undefined;
	readonly saving: boolean;
	readonly refused: boolean;
	readonly pending: boolean;
	readonly queued: AssignmentIntent | undefined;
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
	readonly #savesInFlight = new SvelteMap<string, number>();
	readonly #queuedAssignments = new SvelteMap<string, AssignmentIntent>();
	readonly #mutationEpoch = new SvelteMap<string, number>();
	readonly #queuedRetries = new SvelteMap<string, ReturnType<typeof setTimeout>>();
	readonly #arrivalListeners = new Set<() => void>();
	readonly #monthListeners = new Set<() => void>();
	readonly #settling = new Set<{ month: string; resolve: (settled: boolean) => void }>();
	#watch: { readonly stop: () => void; readonly isAnswered: () => boolean } | undefined;
	#mounted = false;
	#destroyed = false;
	#nextUndoId = 1;
	readonly #undoStacks = new SvelteMap<string, BudgetUndoRecord[]>();
	readonly #redoStacks = new SvelteMap<string, BudgetUndoRecord[]>();
	#activeNoticeId = $state<number | null>(null);
	#actionError = $state('');
	#applyingPlanCount = $state(0);
	readonly hasRefusedAssignmentEdits = $derived.by(() => {
		const view = this.shown;
		return (
			view !== undefined &&
			[...view.groups.flatMap((group) => group.categories), ...view.hidden].some(
				(category) => this.assignment(view.month, category.id).refused
			)
		);
	});

	#month = $state('');
	#today = $state(localToday());
	readonly #client = useConvexClient();
	readonly #query: UseQueryReturn<typeof api.budget.functions.month>;
	readonly #setAssigned = useMutation(api.budget.functions.setAssigned);
	readonly #moveMoney = useMutation(api.budget.functions.moveMoney);
	readonly #cover = useMutation(api.budget.functions.cover);
	readonly #assignNeeded = useMutation(api.budget.functions.assignNeeded);
	readonly #fundTargets = useMutation(api.budget.functions.fundTargets);
	readonly #applyPlan = useMutation(api.budget.functions.applyPlan);
	readonly #setTarget = useMutation(api.categories.functions.setTarget);

	readonly #historyBusy = $derived.by(
		() => this.#applyingPlanCount > 0 || this.#hasPendingMonthMutation(this.month)
	);
	readonly canUndo = $derived.by(
		() => (this.#undoStacks.get(this.month)?.length ?? 0) > 0 && !this.#historyBusy
	);
	readonly canRedo = $derived.by(
		() => (this.#redoStacks.get(this.month)?.length ?? 0) > 0 && !this.#historyBusy
	);
	readonly undoLabel = $derived.by(() => this.#undoStacks.get(this.month)?.at(-1)?.label ?? null);
	readonly redoLabel = $derived.by(() => this.#redoStacks.get(this.month)?.at(-1)?.label ?? null);
	readonly undoNotice = $derived.by((): UndoNotice | null => {
		const top = this.#undoStacks.get(this.month)?.at(-1);
		if (top === undefined || top.id !== this.#activeNoticeId) return null;
		return { label: top.label, count: top.entries.length };
	});
	readonly actionError = $derived.by(() => this.#actionError);
	readonly applyingPlan = $derived.by(() => this.#applyingPlanCount > 0);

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

	constructor(linkedMonth?: string) {
		this.#month = linkedMonth ?? monthOf(localToday());
		this.#query = useQuery(
			api.budget.functions.month,
			() => ({ month: this.month, today: this.today }),
			{ keepPreviousData: true }
		);
	}

	mount(): () => void {
		this.#mounted = true;
		this.#watchMonth();
		const refresh = () => {
			this.refreshToday();
		};
		const timer = setInterval(refresh, 60_000);
		const stopFocus = on(window, 'focus', refresh);
		return () => {
			clearInterval(timer);
			stopFocus();
			this.#destroy();
		};
	}

	#destroy() {
		this.#mounted = false;
		this.#destroyed = true;
		this.#watch?.stop();
		for (const retry of this.#queuedRetries.values()) clearTimeout(retry);
		this.#queuedRetries.clear();
		this.#settle(() => true, false);
	}

	onArrival(listener: () => void): () => void {
		this.#arrivalListeners.add(listener);
		return () => this.#arrivalListeners.delete(listener);
	}

	onMonthChange(listener: () => void): () => void {
		this.#monthListeners.add(listener);
		return () => this.#monthListeners.delete(listener);
	}

	whenSettled(month: string): Promise<boolean> {
		if (this.view?.month === month) return Promise.resolve(true);
		if (this.month !== month || this.error !== undefined || this.#destroyed)
			return Promise.resolve(false);
		return new Promise((resolve) => this.#settling.add({ month, resolve }));
	}

	#settle(waitsFor: (month: string) => boolean, settled: boolean) {
		for (const waiting of [...this.#settling]) {
			if (!waitsFor(waiting.month)) continue;
			this.#settling.delete(waiting);
			waiting.resolve(settled);
		}
	}

	#watchMonth() {
		if (!this.#mounted) return;
		this.#watch?.stop();
		const { month, today } = this;
		let watching = true;
		const onceEveryListenerHasTheResult = (run: () => void) => {
			queueMicrotask(() => {
				if (watching) run();
			});
		};
		const subscription = this.#client.onUpdate(
			api.budget.functions.month,
			{ month, today },
			(view) => {
				onceEveryListenerHasTheResult(() => {
					this.#arrive(view);
				});
			},
			() => {
				onceEveryListenerHasTheResult(() => {
					this.#settle((waiting) => waiting === month, false);
				});
			}
		);
		this.#watch = {
			stop: () => {
				watching = false;
				subscription();
			},
			isAnswered: () => subscription.getCurrentValue() !== undefined
		};
	}

	#arrive(view: BudgetView) {
		this.#flushQueuedIn(view.month);
		for (const listener of [...this.#arrivalListeners]) listener();
		this.#settle((month) => month === view.month, true);
	}

	#flushQueuedIn(month: string) {
		const prefix = `${month}:`;
		for (const key of [...this.#queuedAssignments.keys()]) {
			if (key.startsWith(prefix))
				this.#flushQueued(month, key.slice(prefix.length) as Id<'categories'>, key);
		}
	}

	#periodChanged() {
		this.#watchMonth();
		for (const listener of [...this.#monthListeners]) listener();
	}

	get month() {
		return this.#month;
	}

	get today() {
		return this.#today;
	}

	setMonth(next: string) {
		if (next === this.month) return;
		this.#activeNoticeId = null;
		this.#month = next;
		this.#settle((month) => month !== next, false);
		this.#periodChanged();
		if (this.view !== undefined) this.#flushQueuedIn(next);
	}

	previous() {
		if (this.canGoBack) this.setMonth(addMonths(this.month, -1));
	}

	next() {
		this.setMonth(addMonths(this.month, 1));
	}

	goTo(month: string) {
		const first = this.firstMonth;
		this.setMonth(first !== null && month < first ? first : month);
	}

	readonly onThisMonth = $derived.by(() => this.month === monthOf(this.today));

	thisMonth() {
		this.setMonth(monthOf(this.today));
	}

	refreshToday() {
		const today = localToday();
		if (today === this.#today) return;
		this.#today = today;
		this.#periodChanged();
	}

	dismissUndoNotice() {
		this.#activeNoticeId = null;
	}

	dismissActionError() {
		this.#actionError = '';
	}

	#pushRecord(map: SvelteMap<string, BudgetUndoRecord[]>, month: string, record: BudgetUndoRecord) {
		const current = map.get(month) ?? [];
		const next = [...current, record];
		map.set(month, next.length > MAX_UNDO_HISTORY ? next.slice(-MAX_UNDO_HISTORY) : next);
	}

	#removeRecord(map: SvelteMap<string, BudgetUndoRecord[]>, month: string, id: number) {
		const current = map.get(month);
		if (current === undefined) return;
		const next = current.filter((item) => item.id !== id);
		if (next.length === 0) map.delete(month);
		else map.set(month, next);
	}

	#recordUndo(label: string, month: string, entries: readonly UndoEntry[], showNotice: boolean) {
		const changed = entries.filter((entry) => entry.before !== entry.after);
		if (changed.length === 0) return;
		const record: BudgetUndoRecord = {
			id: this.#nextUndoId++,
			label,
			month,
			entries: changed,
			showNotice
		};
		this.#pushRecord(this.#undoStacks, month, record);
		this.#redoStacks.delete(month);
		this.#activeNoticeId = showNotice && month === this.month ? record.id : null;
	}

	#key(month: string, categoryId: Id<'categories'>) {
		return `${month}:${categoryId}`;
	}

	assignment(month: string, categoryId: Id<'categories'>): AssignmentState {
		const key = this.#key(month, categoryId);
		const edit = this.#assignmentEdits.get(key);
		return {
			amount: edit?.amount,
			saving: edit?.status === 'saving',
			refused: edit?.status === 'refused',
			pending: this.#isPending(month, categoryId),
			queued: this.#queuedAssignments.get(key)
		};
	}

	#isPending(month: string, categoryId: Id<'categories'>) {
		return (this.#pendingBudgetMutations.get(this.#key(month, categoryId)) ?? 0) > 0;
	}

	#hasSaveInFlight(month: string, categoryId: Id<'categories'>) {
		return (this.#savesInFlight.get(this.#key(month, categoryId)) ?? 0) > 0;
	}

	#hasPendingMonthMutation(month: string): boolean {
		const prefix = `${month}:`;
		for (const [key, count] of this.#pendingBudgetMutations) {
			if (key.startsWith(prefix) && count > 0) return true;
		}
		for (const [key, edit] of this.#assignmentEdits) {
			if (key.startsWith(prefix) && edit.status === 'saving') return true;
		}
		for (const key of this.#queuedAssignments.keys()) {
			if (key.startsWith(prefix)) return true;
		}
		return false;
	}

	submitAssignment(
		month: string,
		categoryId: Id<'categories'>,
		intent: AssignmentIntent,
		fallback: number
	) {
		const key = this.#key(month, categoryId);
		const prior = this.#queuedAssignments.get(key) ?? this.#refusedAsSet(key);
		const composed = composeAssignmentIntent(prior, intent);
		if (composed === undefined) return false;
		const waits =
			this.#isPending(month, categoryId) ||
			(composed.kind === 'delta' && this.#hasSaveInFlight(month, categoryId));
		if (!waits && !this.#queuedAssignments.has(key)) {
			const current = this.#savedAssigned(month, categoryId) ?? fallback;
			const next = applyAssignmentIntent(composed, current);
			if (next === undefined) return false;
			void this.#saveAssigned(month, categoryId, next);
			return true;
		}
		this.#queuedAssignments.set(key, composed);
		if (!this.#isPending(month, categoryId) && composed.kind === 'set') {
			this.#flushQueued(month, categoryId, key);
		}
		return true;
	}

	#refusedAsSet(key: string): AssignmentIntent | undefined {
		const edit = this.#assignmentEdits.get(key);
		return edit?.status === 'refused' ? { kind: 'set', amount: edit.amount } : undefined;
	}

	#refuse(key: string, attempted: number) {
		const queued = this.#queuedAssignments.get(key);
		let amount = attempted;
		if (queued?.kind === 'delta') {
			this.#queuedAssignments.delete(key);
			amount = applyAssignmentIntent(queued, attempted) ?? attempted;
		}
		this.#assignmentEdits.set(key, { amount, status: 'refused' });
	}

	cancelQueued(month: string, categoryId: Id<'categories'>) {
		const key = this.#key(month, categoryId);
		this.#clearQueuedRetry(key);
		this.#queuedAssignments.delete(key);
	}

	#assignedIn(view: BudgetView | undefined, categoryId: Id<'categories'>) {
		if (view === undefined) return undefined;
		const row = categoryIn(view, categoryId);
		return row && (this.#confirmedAssigned.get(row) ?? row.assigned);
	}

	#currentView(month: string): BudgetView | undefined {
		const view = this.view;
		if (view?.month !== month || this.#query.isStale) return undefined;
		return this.#watch === undefined || this.#watch.isAnswered() ? view : undefined;
	}

	#savedAssigned(month: string, categoryId: Id<'categories'>) {
		return this.#assignedIn(this.#currentView(month), categoryId);
	}

	retry(month: string, categoryId: Id<'categories'>) {
		const { amount, refused, pending } = this.assignment(month, categoryId);
		if (amount === undefined || !refused || pending) return;
		const isSaved =
			!this.#hasSaveInFlight(month, categoryId) &&
			amount === this.#savedAssigned(month, categoryId);
		if (isSaved) this.restore(month, categoryId);
		else void this.#saveAssigned(month, categoryId, amount);
	}

	restore(month: string, categoryId: Id<'categories'>) {
		const key = this.#key(month, categoryId);
		this.cancelQueued(month, categoryId);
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
		const view = this.#currentView(month);
		if (!view) return;
		const args = { month, today: this.today };
		const bases = ids.map((id) => ({ id, assigned: this.#assignedIn(view, id) }));
		const conflict = ids.some(
			(id) => this.#isPending(month, id) || this.assignment(month, id).saving
		);
		return {
			optimisticUpdate: (store) => {
				const current = store.getQuery(api.budget.functions.month, args);
				if (!current || current.month !== month) return;
				if (conflict) {
					if (change.kind !== 'setAssigned') return;
					const row = categoryIn(current, change.categoryId);
					const amount = row && this.#confirmedAssigned.get(row);
					if (amount === undefined) return;
					const restored = applyAssignedDelta(current, args.today, { ...change, amount });
					if (restored) store.setQuery(api.budget.functions.month, args, restored);
					return;
				}
				if (bases.some(({ id, assigned }) => categoryIn(current, id)?.assigned !== assigned))
					return;
				const next = applyAssignedDelta(current, args.today, change);
				if (!next) return;
				for (const { id, assigned } of bases) {
					const row = categoryIn(next, id);
					if (!row || assigned === undefined || Math.abs(row.assigned) > MAX_CENTS) return;
					this.#confirmedAssigned.set(row, assigned);
				}
				store.setQuery(api.budget.functions.month, args, next);
			}
		};
	}

	#optimisticBatch(
		month: string,
		changes: readonly { categoryId: Id<'categories'>; amount: number }[]
	): MutationOptions | undefined {
		const view = this.#currentView(month);
		if (!view || changes.length === 0) return;
		const args = { month, today: this.today };
		const ids = uniqueCategoryIds(changes.map((change) => change.categoryId));
		const bases = ids.map((id) => ({ id, assigned: this.#assignedIn(view, id) }));
		const conflict = ids.some(
			(id) => this.#isPending(month, id) || this.assignment(month, id).saving
		);
		if (conflict) return;
		return {
			optimisticUpdate: (store) => {
				const current = store.getQuery(api.budget.functions.month, args);
				if (!current || current.month !== month) return;
				if (bases.some(({ id, assigned }) => categoryIn(current, id)?.assigned !== assigned))
					return;
				const next = applyAssignedBatch(current, args.today, changes, { allowOverspent: true });
				if (!next) return;
				for (const { id, assigned } of bases) {
					const row = categoryIn(next, id);
					if (!row || assigned === undefined || Math.abs(row.assigned) > MAX_CENTS) return;
					this.#confirmedAssigned.set(row, assigned);
				}
				store.setQuery(api.budget.functions.month, args, next);
			}
		};
	}

	async #saveAssigned(month: string, categoryId: Id<'categories'>, amount: number) {
		if (this.#isPending(month, categoryId)) return;
		const key = this.#key(month, categoryId);
		const categoryName = this.view ? categoryIn(this.view, categoryId)?.name : undefined;
		this.#clearQueuedRetry(key);
		this.#queuedAssignments.delete(key);
		this.#bumpEpoch([key]);
		const args = { month, categoryId, amount };
		const options = this.#optimistic(month, { kind: 'setAssigned', ...args }, [categoryId]);
		const edit: AssignmentEdit = { amount, status: 'saving' };
		this.#assignmentEdits.set(key, edit);
		adjustCount(this.#savesInFlight, key, 1);
		const saved = await attempt(() => this.#setAssigned(args, options));
		adjustCount(this.#savesInFlight, key, -1);
		if (this.#assignmentEdits.get(key) === edit) {
			if (saved.ok) {
				this.#assignmentEdits.delete(key);
				this.#actionError = '';
				const label = categoryName ? `Assign ${categoryName}` : 'Assign';
				this.#recordUndo(label, month, saved.value.applied, false);
			} else this.#refuse(key, amount);
		}
		this.#flushQueued(month, categoryId, key);
	}

	#adjustPending(keys: readonly string[], delta: 1 | -1) {
		for (const key of keys) adjustCount(this.#pendingBudgetMutations, key, delta);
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
			void this.#saveAssigned(month, categoryId, next);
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
			this.#client.query(api.budget.functions.month, { month, today: this.today })
		);
		this.#adjustPending([key], -1);
		if (this.#destroyed || this.#isPending(month, categoryId)) return;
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
		if (this.#destroyed || this.#isPending(month, categoryId)) return;
		if (this.#hasSaveInFlight(month, categoryId)) return;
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

	async #runPendingMutation<T>(
		month: string,
		categoryIds: readonly Id<'categories'>[],
		run: () => Promise<T>,
		changed: (result: T) => boolean = () => true
	) {
		const entries = uniqueCategoryIds(categoryIds).map((categoryId) => {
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
			.then(() => run())
			.then((result) => {
				succeeded = true;
				value = result;
				this.#actionError = '';
				return result;
			})
			.finally(() => {
				this.#adjustPending(keys, -1);
				if (succeeded && changed(value)) this.#clearPriorRefusals(entries);
				for (const { categoryId, key } of entries) this.#flushQueued(month, categoryId, key);
			});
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
		return await this.#runPendingMutation(month, categoryIds, () => run(options), changed);
	}

	async moveMoney(
		fromCategoryId: Id<'categories'>,
		toCategoryId: Id<'categories'>,
		amount: number
	) {
		const month = this.month;
		const args = { month, fromCategoryId, toCategoryId, amount };
		const result = await this.#runBudgetMutation(month, { kind: 'moveMoney', ...args }, (options) =>
			this.#moveMoney(args, options)
		);
		this.#recordUndo('Move money', month, result.applied, false);
	}

	async cover(categoryId: Id<'categories'>) {
		const month = this.month;
		const result = await this.#runBudgetMutation(
			month,
			{ kind: 'cover', categoryId },
			(options) => this.#cover({ month, categoryId }, options),
			({ added }) => added > 0
		);
		if (result.added > 0) {
			this.#recordUndo('Cover overspending', month, result.applied, false);
		}
		return result.added;
	}

	fundingError(categoryId: Id<'categories'>, source: FundingRefusal['source']) {
		const refusal = this.#fundingRefusals.get(this.#key(this.month, categoryId));
		if (refusal?.source !== source || !this.view) return;
		const row = categoryIn(this.view, categoryId);
		if (row && fundingGoal(row) === refusal.goal) return refusal.message;
	}

	async assignNeeded(categoryId: Id<'categories'>, source: FundingRefusal['source']) {
		const month = this.month;
		if (!this.view || this.#isPending(month, categoryId)) return;
		const row = categoryIn(this.view, categoryId);
		if (!row || neededOf(row) <= 0) return;
		const key = this.#key(month, categoryId);
		const saving = this.#runBudgetMutation(
			month,
			{ kind: 'assignNeeded', categoryId },
			(options) => this.#assignNeeded({ month, categoryId }, options),
			({ added }) => added > 0
		);
		const epoch = this.#mutationEpoch.get(key);
		const assigned = await attempt(() => saving);
		if (assigned.ok) {
			if (assigned.value.added > 0) {
				this.#recordUndo(`Assign ${row.name}`, month, assigned.value.applied, false);
			}
			if (this.#mutationEpoch.get(key) !== epoch || this.month !== month) return;
			return assigned.value.added;
		}
		if (this.#mutationEpoch.get(key) !== epoch || this.month !== month) return;
		this.#fundingRefusals.set(key, {
			source,
			goal: fundingGoal(row),
			message: errorLabel(assigned.error, 'Assign')
		});
	}

	async fundTargets(args: {
		month: string;
		today: string;
		groupId: Id<'categoryGroups'>;
		groupName: string;
		targets: readonly { categoryId: Id<'categories'>; needed: number }[];
		total: number;
	}): Promise<number> {
		const changes: { categoryId: Id<'categories'>; amount: number }[] = [];
		const view = this.view;
		if (view && view.month === args.month) {
			for (const target of args.targets) {
				const before = this.#assignedIn(view, target.categoryId);
				if (before === undefined) continue;
				changes.push({ categoryId: target.categoryId, amount: before + target.needed });
			}
		}
		const options = this.#optimisticBatch(
			args.month,
			changes.length === args.targets.length ? changes : []
		);
		const categoryIds = args.targets.map((target) => target.categoryId);
		const result = await this.#runPendingMutation(
			args.month,
			categoryIds,
			() =>
				this.#fundTargets(
					{
						month: args.month,
						today: args.today,
						groupId: args.groupId,
						expectedTotalCents: args.total,
						expectedTargets: args.targets.map(({ categoryId, needed }) => ({ categoryId, needed }))
					},
					options
				),
			({ added }) => added > 0
		);
		if (result.added > 0) {
			this.#recordUndo(`Fund ${args.groupName}`, args.month, result.applied, true);
		}
		return result.added;
	}

	#expectedFor(
		month: string,
		changes: readonly { categoryId: Id<'categories'>; amount: number }[],
		provided: readonly { categoryId: Id<'categories'>; assigned: number }[] | undefined
	): { categoryId: Id<'categories'>; assigned: number }[] | undefined {
		if (provided !== undefined) return [...provided];
		const view = this.#currentView(month);
		if (!view) return undefined;
		const expected: { categoryId: Id<'categories'>; assigned: number }[] = [];
		for (const { categoryId } of changes) {
			const assigned = this.#assignedIn(view, categoryId);
			if (assigned === undefined) return undefined;
			expected.push({ categoryId, assigned });
		}
		return expected;
	}

	#budgetCheckArgs(options: ApplyPlanOptions) {
		const expectedAvailable =
			options.expectedAvailable !== undefined && options.expectedAvailable.length > 0
				? [...options.expectedAvailable]
				: undefined;
		const expectedReadyToAssign = options.expectedReadyToAssign;
		if (expectedAvailable === undefined && expectedReadyToAssign === undefined) return {};
		return {
			...(expectedAvailable === undefined ? {} : { expectedAvailable }),
			...(expectedReadyToAssign === undefined ? {} : { expectedReadyToAssign }),
			today: this.today
		};
	}

	async applyPlan(
		changes: readonly { categoryId: Id<'categories'>; amount: number }[],
		options: ApplyPlanOptions
	): Promise<boolean> {
		if (changes.length === 0) return true;
		if (changes.length > MAX_PLAN_CHANGES) {
			this.#actionError = `Limit: ${String(MAX_PLAN_CHANGES)} Categories`;
			return false;
		}
		const month = options.month ?? this.month;
		if (this.#applyingPlanCount > 0 || month !== this.month) return false;
		const expected = this.#expectedFor(month, changes, options.expected);
		if (expected === undefined) return false;
		const categoryIds = changes.map((change) => change.categoryId);
		const mutationOptions = this.#optimisticBatch(month, changes);
		const budgetCheckArgs = this.#budgetCheckArgs(options);
		this.#applyingPlanCount += 1;
		this.#actionError = '';
		const saved = await attempt(() =>
			this.#runPendingMutation(
				month,
				categoryIds,
				() =>
					this.#applyPlan(
						{ month, changes: [...changes], expected, ...budgetCheckArgs },
						mutationOptions
					),
				(result) => result.applied.some((entry) => entry.before !== entry.after)
			)
		);
		this.#applyingPlanCount -= 1;
		if (!saved.ok) {
			this.#actionError = errorLabel(saved.error, 'Save');
			return false;
		}
		this.#recordUndo(options.label, month, saved.value.applied, true);
		return true;
	}

	async moveToReadyToAssign(
		categoryId: Id<'categories'>,
		amountCents: number,
		options?: { readonly expectedReadyToAssign?: number }
	): Promise<boolean> {
		const view = this.#currentView(this.month);
		if (
			!view ||
			amountCents <= 0 ||
			this.#isPending(view.month, categoryId) ||
			this.assignment(view.month, categoryId).saving
		) {
			return false;
		}
		const row = categoryIn(view, categoryId);
		if (!row) return false;
		const base = this.#confirmedAssigned.get(row) ?? row.assigned;
		if (base !== row.assigned) return false;
		return await this.applyPlan([{ categoryId, amount: row.assigned - amountCents }], {
			label: 'Move to Ready to Assign',
			month: view.month,
			expected: [{ categoryId, assigned: row.assigned }],
			expectedAvailable: [{ categoryId, available: row.available }],
			...(options?.expectedReadyToAssign === undefined
				? {}
				: { expectedReadyToAssign: options.expectedReadyToAssign })
		});
	}

	#isStaleHistory(
		record: BudgetUndoRecord,
		expected: readonly { categoryId: Id<'categories'>; assigned: number }[]
	): boolean {
		const view = this.#currentView(record.month);
		if (!view) return false;
		return expected.some(
			({ categoryId, assigned }) => this.#assignedIn(view, categoryId) !== assigned
		);
	}

	#discardStaleHistory(
		sourceMap: SvelteMap<string, BudgetUndoRecord[]>,
		record: BudgetUndoRecord,
		direction: 'undo' | 'redo'
	) {
		this.#removeRecord(sourceMap, record.month, record.id);
		if (this.#activeNoticeId === record.id) this.#activeNoticeId = null;
		this.#actionError =
			direction === 'undo'
				? 'Budget: Changed elsewhere, undo cleared'
				: 'Budget: Changed elsewhere, redo cleared';
	}

	#handleHistoryFailure(
		sourceMap: SvelteMap<string, BudgetUndoRecord[]>,
		record: BudgetUndoRecord,
		direction: 'undo' | 'redo',
		error: CallError | undefined
	) {
		if (error?.code === 'INVALID_INPUT' || error?.code === 'NOT_FOUND') {
			this.#discardStaleHistory(sourceMap, record, direction);
			return;
		}
		this.#actionError = errorLabel(error, direction === 'undo' ? 'Undo' : 'Redo');
	}

	async #stepHistory(direction: 'undo' | 'redo'): Promise<boolean> {
		const sourceMap = direction === 'undo' ? this.#undoStacks : this.#redoStacks;
		const targetMap = direction === 'undo' ? this.#redoStacks : this.#undoStacks;
		const record = sourceMap.get(this.month)?.at(-1);
		if (
			this.#applyingPlanCount > 0 ||
			this.#hasPendingMonthMutation(this.month) ||
			record === undefined
		)
			return false;
		const isUndo = direction === 'undo';
		const changes = record.entries.map((entry) => ({
			categoryId: entry.categoryId,
			amount: isUndo ? entry.before : entry.after
		}));
		const expected = record.entries.map((entry) => ({
			categoryId: entry.categoryId,
			assigned: isUndo ? entry.after : entry.before
		}));
		if (this.#isStaleHistory(record, expected)) {
			this.#discardStaleHistory(sourceMap, record, direction);
			return false;
		}
		const categoryIds = changes.map((change) => change.categoryId);
		const mutationOptions = this.#optimisticBatch(record.month, changes);
		this.#applyingPlanCount += 1;
		this.#actionError = '';
		const saved = await attempt(() =>
			this.#runPendingMutation(
				record.month,
				categoryIds,
				() => this.#applyPlan({ month: record.month, changes, expected }, mutationOptions),
				(result) => result.applied.some((entry) => entry.before !== entry.after)
			)
		);
		this.#applyingPlanCount -= 1;
		if (!saved.ok) {
			this.#handleHistoryFailure(sourceMap, record, direction, saved.error);
			return false;
		}
		this.#removeRecord(sourceMap, record.month, record.id);
		this.#pushRecord(targetMap, record.month, record);
		this.#activeNoticeId =
			!isUndo && record.showNotice && record.month === this.month ? record.id : null;
		return true;
	}

	async undo(): Promise<boolean> {
		if (this.#currentView(this.month) === undefined) return false;
		return await this.#stepHistory('undo');
	}

	async redo(): Promise<boolean> {
		if (this.#currentView(this.month) === undefined) return false;
		return await this.#stepHistory('redo');
	}

	async setTarget(
		categoryId: Id<'categories'>,
		target: FunctionArgs<typeof api.categories.functions.setTarget>['target']
	) {
		await this.#setTarget({ categoryId, target });
		this.#actionError = '';
		for (const key of this.#fundingRefusals.keys()) {
			if (key.endsWith(`:${categoryId}`)) this.#fundingRefusals.delete(key);
		}
	}
}

export const [getBudgetMonth, setBudgetMonth] = createContext<BudgetMonth>();
