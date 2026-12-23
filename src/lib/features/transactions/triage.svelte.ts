import { SvelteMap } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { mainRegion, type FocusReturn } from '$lib/shared/focusReturn';

import { labelOf } from './categoryChoices';
import { dedupeById } from './domain/dedupe';
import { applied, UNCATEGORIZED_OPTION } from './domain/rowOperations';
import { advance, back, refuse, settle, skip, start, type TriageQueue } from './domain/triageQueue';
import { usePaginatedQuery } from './paginatedQuery.svelte';
import type { CategoryChange, CategorySave, RegisterController } from './register.svelte';
import type { RegisterFilters } from './registerFilters.svelte';
import { payeeOf, type Row } from './registerRows.svelte';
import { optionOf, savedOptionOf } from './transactionDraft';

type TransactionId = Id<'transactions'>;
type Queue = TriageQueue<TransactionId>;

export interface TriageHost extends Pick<
	RegisterController,
	'categoryChange' | 'choicesFor' | 'edit' | 'isPickerLocked' | 'rememberingFor' | 'saveCategory'
> {
	readonly filters: RegisterFilters;
	readonly loaded: () => readonly Row[];
	readonly projected: (row: Row) => Row;
	readonly movesAccounts: (row: Row) => boolean;
	readonly editing: () => boolean;
	readonly onopen: () => void;
	readonly onfinish: (categorized: number) => void;
	readonly onproblem: (problem: string) => void;
	readonly returnTo: () => HTMLElement | null | undefined;
}

interface Suggestion {
	readonly option: string;
	readonly label: string;
}

const PAGE_SIZE = 50;
const RUNNING_LOW = 10;
const SETTLE_MS = 250;
const NO_CARDS: Queue = start([]);

const needsCategory = (row: Row) => row.categoryId === null && !row.splits && !row.transfer;
const cardOf = (row: Row) => ({ id: row._id, payeeId: row.payeeId });

export class Triage {
	readonly #host: TriageHost;
	readonly #more;
	#opener: HTMLElement | null = null;
	#active = $state(false);
	#visit = $state(0);
	#queue = $state.raw(NO_CARDS);
	#suggestion = $state.raw<Suggestion | undefined>();
	#lookingUp = $state(false);
	remember = $state(true);
	readonly #seen = new SvelteMap<TransactionId, Row>();
	#lastPicks: ReadonlyMap<string, string> = new Map();
	#categorized: ReadonlySet<TransactionId> = new Set();
	#handedOff: TransactionId | undefined;
	#changedAt = 0;

	readonly #rows = $derived.by(() =>
		this.#active ? dedupeById([...this.#host.loaded(), ...this.#more.results]) : []
	);
	readonly #open = $derived.by(() =>
		this.#rows
			.map((row) => this.#host.projected(row))
			.filter((row) => needsCategory(row) && !this.#host.movesAccounts(row))
			.map(cardOf)
	);
	readonly #mayGrow = $derived.by(
		() => this.#more.status !== 'Exhausted' && this.#more.error === undefined
	);
	readonly #left = $derived.by(
		() => this.#open.filter((card) => !this.#queue.skipped.has(card.id)).length
	);

	readonly showing = $derived.by(() => this.#active && !this.#host.editing());
	readonly failed = $derived.by(() => this.#more.error !== undefined);
	readonly card = $derived.by(() => {
		const { current } = this.#queue;
		const row = current && this.find(current.id);
		if (row === undefined) return undefined;
		return {
			row,
			payee: payeeOf(row),
			option: savedOptionOf(row),
			choices: this.#host.choicesFor(row),
			remembering: this.#host.rememberingFor(row)
		};
	});
	readonly suggestion = $derived.by(() => this.#suggestion);
	readonly left = $derived.by(() => `${String(this.#left)}${this.#mayGrow ? '+' : ''} left`);
	readonly canGoBack = $derived.by(() => this.#queue.trail.length > 0 && !this.#lookingUp);
	readonly lookingUp = $derived.by(() => this.#lookingUp);
	readonly locked = $derived.by(
		() => this.#lookingUp || (this.card !== undefined && this.#host.isPickerLocked(this.card.row))
	);
	readonly alert = $derived.by(() => {
		const { current, refused } = this.#queue;
		const shown = [...refused].find(([id]) => id === current?.id) ?? [...refused].at(-1);
		return shown === undefined ? '' : this.#refusalText(...shown);
	});

	readonly returnFocus: FocusReturn = {
		opener: () => this.#opener,
		continuation: () => this.#host.returnTo(),
		fallback: mainRegion
	};

	constructor(host: TriageHost) {
		this.#host = host;
		this.#more = usePaginatedQuery(
			api.transactions.functions.list,
			() => {
				const { args, scope, settled } = host.filters;
				if (!this.#active || !settled || args.categoryId !== undefined) return 'skip';
				return { ...scope, ...args, uncategorized: true as const };
			},
			{
				initialNumItems: PAGE_SIZE,
				visit: () => this.#visit,
				onarrival: () => {
					this.settle();
				}
			}
		);
	}

	open(opener: HTMLElement | null) {
		this.#host.onopen();
		this.#opener = opener;
		this.#visit += 1;
		this.#seen.clear();
		this.#lastPicks = new Map();
		this.#categorized = new Set();
		this.#handedOff = undefined;
		this.#lookingUp = false;
		this.#queue = NO_CARDS;
		this.#suggestion = undefined;
		this.#active = true;
		this.#show(start(this.#open));
	}

	close() {
		if (!this.#active) return;
		const [unsaved] = this.#queue.refused;
		const problem = unsaved && this.#refusalText(...unsaved);
		if (this.#open.length === 0) this.#opener = null;
		this.#active = false;
		this.#host.onfinish(this.#categorized.size);
		if (problem !== undefined) this.#host.onproblem(problem);
	}

	settle() {
		if (!this.#active) return;
		const { current } = this.#queue;
		if (current !== undefined && current.id === this.#handedOff && !this.#isOpen(current.id)) {
			this.#handedOff = undefined;
			this.#count(current.id, true);
		}
		this.#show(settle(this.#queue, this.#open));
	}

	forget(id: TransactionId) {
		if (this.#handedOff === id) this.#handedOff = undefined;
	}

	find(id: TransactionId): Row | undefined {
		const row = this.#rows.find((other) => other._id === id) ?? this.#seen.get(id);
		return row && this.#host.projected(row);
	}

	pick(option: string) {
		const row = this.#ready();
		if (row === undefined || this.#host.isPickerLocked(row)) return;
		if (option === UNCATEGORIZED_OPTION && needsCategory(row)) {
			this.#show(skip(this.#queue, this.#open));
			return;
		}
		if (row.transfer || row.splits) {
			this.#handOff(row, option);
			return;
		}
		const remember = this.remember && this.#host.rememberingFor(row) !== undefined;
		const picked = this.#host.categoryChange({ row, option, remember });
		if (picked === undefined) this.#show(advance(this.#queue, this.#open, row.payeeId));
		else void this.#save(row, picked);
	}

	acceptSuggestion() {
		if (this.#suggestion !== undefined) this.pick(this.#suggestion.option);
	}

	skip() {
		if (this.#ready() !== undefined) this.#show(skip(this.#queue, this.#open));
	}

	back() {
		if (this.canGoBack) this.#show(back(this.#queue));
	}

	split() {
		const row = this.#ready();
		if (row !== undefined) this.#handOff(row, optionOf({ kind: 'split' }));
	}

	#isOpen(id: TransactionId) {
		return this.#open.some((card) => card.id === id);
	}

	#ready(): Row | undefined {
		if (this.#lookingUp || !this.showing) return undefined;
		if (performance.now() - this.#changedAt < SETTLE_MS) return undefined;
		return this.card?.row;
	}

	#show(next: Queue) {
		const before = this.#queue.current?.id;
		this.#queue = next;
		if (next.current !== undefined && next.current.id !== before) this.#turnTo(next.current.id);
		if (this.#left < RUNNING_LOW && this.#more.status === 'CanLoadMore')
			this.#more.loadMore(PAGE_SIZE);
		if (next.current === undefined && this.#more.status === 'Exhausted') this.close();
	}

	#turnTo(id: TransactionId) {
		this.#changedAt = performance.now();
		this.remember = true;
		const saved = this.#rows.find((row) => row._id === id);
		if (saved !== undefined) this.#seen.set(id, saved);
		const row = this.find(id);
		this.#suggestion = row && this.#suggestionFor(row);
	}

	#suggestionFor(row: Row): Suggestion | undefined {
		const last = row.payeeId === null ? undefined : this.#lastPicks.get(row.payeeId);
		const option = last ?? row.rememberedCategoryId ?? undefined;
		const label = option && labelOf(this.#host.choicesFor(row), option);
		return option && label ? { option, label } : undefined;
	}

	#handOff(row: Row, option: string) {
		this.#handedOff = row._id;
		this.#host.edit(row, option);
	}

	async #save(row: Row, picked: CategoryChange) {
		const visit = this.#visit;
		const moves = picked.change.phase === 'lookup';
		this.#lookingUp = moves;
		const leave = () => {
			if (this.#visit === visit) this.#leave(row, picked.change.option);
		};
		const saving = this.#host.saveCategory(row, picked, {
			hold: false,
			...(moves ? { onsend: leave } : {})
		});
		if (!moves) leave();
		this.#afterSave(row, picked, await saving, this.#visit === visit);
	}

	#leave(row: Row, option: string) {
		this.#lookingUp = false;
		if (option === UNCATEGORIZED_OPTION) {
			this.#count(row._id, false);
			this.#show(skip(this.#queue, this.#open));
			return;
		}
		this.#count(row._id, true);
		if (row.payeeId !== null)
			this.#lastPicks = new Map([...this.#lastPicks, [row.payeeId, option]]);
		if (this.#active) this.#show(advance(this.#queue, this.#open, row.payeeId));
	}

	#afterSave(row: Row, picked: CategoryChange, result: CategorySave, sameVisit: boolean) {
		switch (result.kind) {
			case 'saved':
				if (sameVisit) this.#seen.set(row._id, applied({ ...row, id: row._id }, picked.change));
				return;
			case 'superseded':
				return;
			case 'handOff':
				if (sameVisit) this.#lookingUp = false;
				this.#handOff(row, picked.change.option);
				return;
			case 'refused':
				this.#refused(row, picked.change.option, result.reason, sameVisit);
		}
	}

	#refused(row: Row, option: string, reason: string, sameVisit: boolean) {
		if (!sameVisit || !this.#active) {
			this.#host.onproblem(`${payeeOf(row)}: ${reason}`);
			return;
		}
		this.#count(row._id, option === UNCATEGORIZED_OPTION);
		this.#lastPicks = new Map(
			[...this.#lastPicks].filter(([payeeId, last]) => payeeId !== row.payeeId || last !== option)
		);
		this.#queue = refuse(this.#queue, row._id, reason);
		this.settle();
	}

	#count(id: TransactionId, categorized: boolean) {
		const others = [...this.#categorized].filter((other) => other !== id);
		this.#categorized = new Set(categorized ? [...others, id] : others);
	}

	#refusalText(id: TransactionId, reason: string) {
		const row = this.find(id);
		return row === undefined ? reason : `${payeeOf(row)}: ${reason}`;
	}
}
