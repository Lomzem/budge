import type { FunctionReturnType } from 'convex/server';
import { useQuery } from 'convex-svelte';
import { tick } from 'svelte';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { getShellQueries } from '$lib/features/shell';

import { dedupeById } from './domain/dedupe';
import { registerPage } from './domain/transactionFilters';
import { usePaginatedQuery } from './paginatedQuery.svelte';
import type { RegisterFilters } from './registerFilters.svelte';

export type Row = FunctionReturnType<typeof api.transactions.functions.list>['page'][number];

export function payeeOf(row: Pick<Row, 'payeeName' | 'transfer'>) {
	return row.payeeName ?? (row.transfer ? 'Transfer' : 'No Payee');
}

const PAGE_SIZE = 50;

export interface LoadedRows {
	readonly ids: readonly Id<'transactions'>[];
	readonly button: EventTarget | null;
}

interface RowsEvents {
	readonly onloaded: (loaded: LoadedRows) => void;
	readonly onarrival: () => void;
}

class Visit {
	readonly scope: string;
	advances = $state(0);

	constructor(scope: string) {
		this.scope = scope;
	}
}

export class RegisterRows {
	readonly #filters: RegisterFilters;
	readonly #events: RowsEvents;
	readonly #shell = getShellQueries();
	readonly #first;
	readonly #second;
	readonly #accountUnapproved;
	readonly #accountBankChanges;
	#requested: {
		before: Set<Id<'transactions'>>;
		visit: Visit;
		button: EventTarget | null;
	} | null = null;
	readonly #visit = $derived.by(() => new Visit(this.#filters.key));

	readonly #hasSecond = $derived.by(() => {
		const { filtering, args } = this.#filters;
		return !filtering || (args.categoryId !== undefined && args.bankChanges === undefined);
	});
	readonly #secondShown = $derived.by(() => this.#first.status === 'Exhausted' && this.#hasSecond);
	readonly all: Row[] = $derived.by(() =>
		dedupeById(
			this.#secondShown ? [...this.#first.results, ...this.#second.results] : this.#first.results
		)
	);
	readonly loading = $derived.by(
		() =>
			!this.#filters.settled ||
			this.#first.isLoading ||
			(this.#secondShown && this.#second.isLoading)
	);
	readonly failed = $derived.by(
		() => this.#first.error !== undefined || this.#second.error !== undefined
	);
	readonly ready = $derived.by(() => !this.loading && !this.failed);
	readonly #more = $derived.by(() => (this.#secondShown ? this.#second : this.#first));
	readonly paging = $derived.by(() =>
		registerPage(this.#more.status, this.#filters.filtering, this.all.length, this.#visit.advances)
	);
	readonly loadingMore = $derived.by(() => this.#more.status === 'LoadingMore');
	readonly canShowMore = $derived.by(
		() => this.paging === 'more' || this.paging === 'search' || this.loadingMore
	);
	readonly unapprovedCount = $derived.by(() =>
		this.#filters.scopeAccountId === undefined
			? (this.#shell.unapprovedCount.data ?? 0)
			: (this.#accountUnapproved.data ?? 0)
	);
	readonly countsReady = $derived.by(() =>
		this.#filters.scopeAccountId === undefined
			? !this.#shell.unapprovedCount.isLoading && !this.#shell.bankChangeCount.isLoading
			: !this.#accountUnapproved.isLoading
	);
	readonly bankChangesCut = $derived.by(() => {
		const count =
			this.#filters.scopeAccountId === undefined
				? this.#shell.bankChangeCount
				: this.#accountBankChanges;
		return count.data?.complete === false;
	});

	constructor(filters: RegisterFilters, events: RowsEvents) {
		this.#filters = filters;
		this.#events = events;
		const pages = {
			initialNumItems: PAGE_SIZE,
			visit: () => this.#visit,
			onarrival: () => {
				this.#arrive();
			}
		};
		const list = api.transactions.functions.list;
		this.#first = usePaginatedQuery(
			list,
			() => {
				if (!filters.settled) return 'skip';
				return filters.filtering
					? { ...filters.scope, ...filters.args }
					: { ...filters.scope, approval: 'unapproved' as const };
			},
			pages
		);
		this.#second = usePaginatedQuery(
			list,
			() => {
				if (this.#first.status !== 'Exhausted' || !this.#hasSecond) return 'skip';
				return filters.filtering
					? { ...filters.scope, ...filters.args, splitLines: true }
					: { ...filters.scope, approval: 'approved' as const };
			},
			pages
		);
		this.#accountUnapproved = useQuery(api.transactions.functions.unapprovedCount, () =>
			!filters.settled || filters.scopeAccountId === undefined
				? 'skip'
				: { accountId: filters.scopeAccountId }
		);
		this.#accountBankChanges = useQuery(api.transactions.functions.bankChangeCount, () =>
			filters.settled && filters.args.bankChanges && filters.scopeAccountId !== undefined
				? { accountId: filters.scopeAccountId }
				: 'skip'
		);
	}

	#arrive() {
		if (this.paging === 'advance' && !this.#more.error) {
			this.#visit.advances++;
			this.#more.loadMore(PAGE_SIZE);
		}
		this.#answerRequest();
		this.#events.onarrival();
	}

	#answerRequest() {
		const request = this.#requested;
		if (request === null || this.loadingMore || this.loading) return;
		this.#requested = null;
		if (request.visit !== this.#visit) return;
		const ids = this.all.filter((row) => !request.before.has(row._id)).map((row) => row._id);
		if (ids.length === 0) return;
		void tick().then(() => {
			if (request.visit === this.#visit) this.#events.onloaded({ ids, button: request.button });
		});
	}

	showMore(button: EventTarget | null) {
		if (this.#more.status !== 'CanLoadMore') return;
		this.#requested = {
			before: new Set(this.all.map((row) => row._id)),
			visit: this.#visit,
			button
		};
		this.#more.loadMore(PAGE_SIZE);
	}
}
