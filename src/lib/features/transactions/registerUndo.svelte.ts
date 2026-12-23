import type { FunctionReturnType } from 'convex/server';
import { SvelteMap } from 'svelte/reactivity';

import type { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';

import type { RegisterFilters } from './registerFilters.svelte';
import type { SelectionPerScope } from './selection.svelte';

type TransactionId = Id<'transactions'>;
type Categorized = FunctionReturnType<typeof api.transactions.functions.categorizeMany>;
type Outcome = { text: string } & (
	| { kind: 'approved'; transactionIds: TransactionId[] }
	| { kind: 'categorized'; record: Categorized; label: string }
	| { kind: 'undone' }
);
type Undoable = Outcome & { scopeKey: string; typedSearch: string };

export function touchedBy(entry: Outcome): readonly TransactionId[] {
	if (entry.kind === 'approved') return entry.transactionIds;
	if (entry.kind === 'categorized') return entry.record.changes.map((c) => c.transactionId);
	return [];
}

export class RegisterUndo {
	readonly #filters: RegisterFilters;
	readonly #selection: SelectionPerScope;
	#entry = $state<Undoable | null>(null);
	#revision = 0;
	#claimed = 0;
	#destroyed = false;
	readonly #retiredAt = new SvelteMap<TransactionId, number>();

	readonly shown = $derived.by(() => {
		const entry = this.#entry;
		return entry?.scopeKey === this.#filters.key && entry.typedSearch === this.#filters.typedSearch
			? entry
			: null;
	});

	constructor(filters: RegisterFilters, selection: SelectionPerScope) {
		this.#filters = filters;
		this.#selection = selection;
	}

	destroy() {
		this.#destroyed = true;
		this.#claimed = ++this.#revision;
	}

	begin(trackSelection = false) {
		if (this.#entry?.kind === 'undone') this.#entry = null;
		const revision = ++this.#revision;
		let from = this.#selection.mark();
		const typed = this.#filters.values.search;
		const inView = () =>
			!this.#destroyed && from.scope === this.#filters.key && this.#filters.values.search === typed;
		const ownsSelection = () => inView() && this.#selection.owns(from);
		const ownsContext = () => (trackSelection ? ownsSelection() : inView());
		return {
			inView,
			ownsSelection,
			claimUndo: (outcome: Outcome) => {
				if (!ownsContext() || revision <= this.#claimed || this.#isRetired(outcome, revision)) {
					return false;
				}
				this.#claimed = revision;
				this.#entry = { ...outcome, scopeKey: from.scope, typedSearch: typed.trim() };
				return true;
			},
			ownsUndo: () => ownsContext() && this.#claimed === revision && this.#entry !== null,
			retireOverlapping: (ids: readonly TransactionId[]) => {
				this.#retireAt(ids, revision);
			},
			clearSelection: () => {
				this.#selection.clear();
				from = this.#selection.mark();
			}
		};
	}

	take() {
		const entry = this.shown;
		if (entry === null || entry.kind === 'undone') return undefined;
		const origin = this.#claimed;
		const operation = this.begin();
		const revision = this.#revision;
		this.#entry = null;
		return {
			entry,
			operation,
			putBack: (): 'restored' | 'superseded' | 'retired' => {
				if (this.#destroyed || this.#isRetired(entry, origin)) return 'retired';
				if (this.#entry !== null || revision <= this.#claimed) return 'superseded';
				this.#entry = entry;
				return 'restored';
			}
		};
	}

	retiring() {
		const revision = ++this.#revision;
		return (ids: readonly TransactionId[]) => {
			this.#retireAt(ids, revision);
		};
	}

	#isRetired(entry: Outcome, since: number) {
		return touchedBy(entry).some((id) => (this.#retiredAt.get(id) ?? 0) > since);
	}

	#retireAt(ids: readonly TransactionId[], at: number) {
		if (ids.length === 0) return;
		for (const id of ids) this.#retiredAt.set(id, Math.max(this.#retiredAt.get(id) ?? 0, at));
		if (
			this.#entry !== null &&
			this.#claimed < at &&
			touchedBy(this.#entry).some((id) => ids.includes(id))
		) {
			this.#entry = null;
		}
	}
}
