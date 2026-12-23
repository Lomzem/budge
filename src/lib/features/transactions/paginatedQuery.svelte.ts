import type { ConvexClient, PaginationStatus } from 'convex/browser';
import type { FunctionArgs, FunctionReference } from 'convex/server';
import { convexToJson, jsonToConvex, type JSONValue, type Value } from 'convex/values';
import { useConvexClient, type usePaginatedQuery as libraryQuery } from 'convex-svelte';
import { Result } from 'effect';
import { createSubscriber } from 'svelte/reactivity';

type ArgsOrSkip<Query extends FunctionReference<'query'>> = Exclude<
	Parameters<typeof libraryQuery<Query>>[1],
	undefined | ((...args: never[]) => unknown)
>;
type PageItem<Query extends FunctionReference<'query'>> = Query['_returnType'] extends {
	page: (infer Item)[];
}
	? Item
	: never;
type PaginatedClient = Pick<ConvexClient, 'onPaginatedUpdate_experimental'>;

interface Pages<Item> {
	readonly results: Item[];
	readonly status: PaginationStatus;
	readonly loadMore: (count: number) => boolean;
}

interface PagesOrError<Item> extends Pages<Item> {
	readonly error: Error | undefined;
}

function nothingLoaded(): PagesOrError<never> {
	return { results: [], status: 'LoadingFirstPage', loadMore: () => false, error: undefined };
}

function toError(cause: unknown) {
	return cause instanceof Error ? cause : new Error(String(cause));
}

function isInvalidCursor(error: Error) {
	if (error.message.includes('InvalidCursor')) return true;
	const data: unknown = 'data' in error ? error.data : undefined;
	return (
		typeof data === 'object' &&
		data !== null &&
		'isConvexSystemError' in data &&
		data.isConvexSystemError === true &&
		'paginationError' in data &&
		data.paginationError === 'InvalidCursor'
	);
}

export class PageSubscription<Query extends FunctionReference<'query'>> {
	readonly #client: PaginatedClient;
	readonly #query: Query;
	readonly #args: FunctionArgs<Query>;
	readonly #initialNumItems: number;
	#current: PagesOrError<PageItem<Query>> = nothingLoaded();
	#mayReset = true;

	constructor(
		client: PaginatedClient,
		query: Query,
		args: FunctionArgs<Query>,
		initialNumItems: number
	) {
		this.#client = client;
		this.#query = query;
		this.#args = args;
		this.#initialNumItems = initialNumItems;
	}

	get current() {
		return this.#current;
	}

	start(onupdate: () => void, onarrival: () => void): () => void {
		let stopped = false;
		let close: (() => void) | undefined;
		const arrive = () => {
			onupdate();
			queueMicrotask(() => {
				if (!stopped) onarrival();
			});
		};
		const fail = (error: Error) => {
			if (!this.#mayReset || !isInvalidCursor(error)) {
				this.#current = { ...this.#current, error };
				return;
			}
			this.#mayReset = false;
			this.#current = nothingLoaded();
			queueMicrotask(() => {
				if (stopped) return;
				close?.();
				open();
				arrive();
			});
		};
		const open = () => {
			const opened = Result.try(() =>
				this.#client.onPaginatedUpdate_experimental(
					this.#query,
					this.#args,
					{ initialNumItems: this.#initialNumItems },
					(pages) => {
						if (stopped) return;
						this.#receive(pages as unknown as Pages<PageItem<Query>> | undefined);
						arrive();
					},
					(error) => {
						if (stopped) return;
						fail(error);
						arrive();
					}
				)
			);
			if (Result.isFailure(opened)) {
				close = undefined;
				this.#current = { ...this.#current, error: toError(opened.failure) };
				return;
			}
			const subscription = opened.success;
			close = () => {
				subscription.unsubscribe();
			};
			const cached = Result.try(() => subscription.getCurrentValue());
			if (Result.isFailure(cached)) fail(toError(cached.failure));
			else this.#receive(cached.success as unknown as Pages<PageItem<Query>> | undefined);
		};
		this.#mayReset = true;
		open();
		return () => {
			stopped = true;
			close?.();
		};
	}

	#receive(pages: Pages<PageItem<Query>> | undefined) {
		if (pages === undefined) return;
		if (pages.status !== 'LoadingFirstPage') this.#mayReset = true;
		const { results, status, loadMore } = pages;
		this.#current = { results, status, loadMore, error: undefined };
	}
}

export interface PaginatedQuery<Query extends FunctionReference<'query'>> {
	readonly results: PageItem<Query>[];
	readonly status: PaginationStatus;
	readonly isLoading: boolean;
	readonly error: Error | undefined;
	readonly loadMore: (count: number) => boolean;
}

export function usePaginatedQuery<Query extends FunctionReference<'query'>>(
	query: Query,
	args: () => ArgsOrSkip<Query>,
	options: {
		readonly initialNumItems: number;
		readonly visit: () => unknown;
		readonly onarrival: () => void;
	}
): PaginatedQuery<Query> {
	const client = useConvexClient();
	const argsKey = $derived(JSON.stringify(convexToJson(args() as Value)));
	const live = $derived.by(() => {
		options.visit();
		const parsed = jsonToConvex(JSON.parse(argsKey) as JSONValue) as ArgsOrSkip<Query>;
		if (parsed === 'skip') return undefined;
		const subscription = new PageSubscription(client, query, parsed, options.initialNumItems);
		const subscribe = createSubscriber((update) => subscription.start(update, options.onarrival));
		return {
			get current() {
				subscribe();
				return subscription.current;
			}
		};
	});
	const pages = $derived(live?.current ?? nothingLoaded());
	return {
		get results() {
			return pages.results;
		},
		get status() {
			return pages.status;
		},
		get isLoading() {
			if (live === undefined || pages.error !== undefined) return false;
			return pages.status === 'LoadingFirstPage' || pages.status === 'LoadingMore';
		},
		get error() {
			return pages.error;
		},
		loadMore: (count) => pages.loadMore(count)
	};
}
