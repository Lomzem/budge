import assert from 'node:assert/strict';

import type { ConvexClient } from 'convex/browser';
import { ConvexError } from 'convex/values';
import { describe, expect, test, vi } from 'vitest';

import { api } from '$convex/_generated/api';

import { PageSubscription } from './paginatedQuery.svelte';

const list = api.transactions.functions.list;

type Subscribe = ConvexClient['onPaginatedUpdate_experimental'];

function pagesOf(results: readonly string[], status = 'CanLoadMore') {
	return { results, status, loadMore: () => true };
}

function fakeClient(cached: () => unknown = () => undefined) {
	const opened: {
		args: unknown;
		deliver: (pages: unknown) => void;
		fail: (error: Error) => void;
		unsubscribe: ReturnType<typeof vi.fn>;
	}[] = [];
	const subscribe = vi.fn((_query: unknown, args: unknown, ...rest: unknown[]) => {
		const [, deliver, fail] = rest as [unknown, (pages: unknown) => void, (error: Error) => void];
		const unsubscribe = vi.fn();
		opened.push({ args, deliver, fail, unsubscribe });
		return { unsubscribe, getCurrentValue: cached };
	});
	const client = { onPaginatedUpdate_experimental: subscribe as unknown as Subscribe };
	const live = () => {
		const last = opened.at(-1);
		assert(last);
		return last;
	};
	return { client, opened, live };
}

function start(cached?: () => unknown) {
	const fake = fakeClient(cached);
	const subscription = new PageSubscription(fake.client, list, {} as never, 50);
	const onupdate = vi.fn();
	const onarrival = vi.fn();
	const stop = subscription.start(onupdate, onarrival);
	return { ...fake, subscription, onupdate, onarrival, stop };
}

const invalidCursor = () => new Error('InvalidCursor: the page moved');

describe('PageSubscription', () => {
	test('its rows are readable at every update', () => {
		const { live, subscription, onupdate } = start();
		const seen: unknown[] = [];
		onupdate.mockImplementation(() => seen.push(subscription.current.results));
		live().deliver(pagesOf(['a']));
		live().deliver(pagesOf(['a', 'b'], 'Exhausted'));
		expect(seen).toEqual([['a'], ['a', 'b']]);
		expect(subscription.current.status).toBe('Exhausted');
	});

	test('an arrival waits until every query of the same transition has its new rows', async () => {
		const { client, opened } = fakeClient();
		const waiting = new PageSubscription(client, list, {} as never, 50);
		const done = new PageSubscription(client, list, {} as never, 50);
		const seen: unknown[] = [];
		const onarrival = () => seen.push([...waiting.current.results, ...done.current.results]);
		waiting.start(vi.fn(), onarrival);
		done.start(vi.fn(), onarrival);
		opened[0]?.deliver(pagesOf(['moves', 'stays']));
		opened[1]?.deliver(pagesOf([]));
		await Promise.resolve();
		opened[0]?.deliver(pagesOf(['stays']));
		opened[1]?.deliver(pagesOf(['moves']));
		await Promise.resolve();
		expect(seen).toEqual([
			['moves', 'stays'],
			['moves', 'stays'],
			['stays', 'moves'],
			['stays', 'moves']
		]);
	});

	test('shows a cached result before the first arrival', () => {
		const { subscription, onarrival } = start(() => pagesOf(['cached']));
		expect(subscription.current.results).toEqual(['cached']);
		expect(onarrival).not.toHaveBeenCalled();
	});

	test.each([
		['named in the message', invalidCursor()],
		[
			'carried as data',
			new ConvexError({ isConvexSystemError: true, paginationError: 'InvalidCursor' })
		]
	])('an InvalidCursor %s drops the pages and subscribes afresh', async (_how, error) => {
		const { live, opened, subscription, onarrival } = start();
		live().deliver(pagesOf(['stale']));
		live().fail(error);
		expect(subscription.current).toMatchObject({
			results: [],
			status: 'LoadingFirstPage',
			error: undefined
		});
		await Promise.resolve();
		expect(opened).toHaveLength(2);
		expect(opened[0]?.unsubscribe).toHaveBeenCalledOnce();
		live().deliver(pagesOf(['fresh']));
		expect(subscription.current.results).toEqual(['fresh']);
		await Promise.resolve();
		expect(onarrival).toHaveBeenCalled();
	});

	test('a cursor that keeps failing surfaces its error instead of resetting forever', async () => {
		const { live, opened, subscription } = start();
		live().fail(invalidCursor());
		await Promise.resolve();
		live().deliver(pagesOf([], 'LoadingFirstPage'));
		const again = invalidCursor();
		live().fail(again);
		await Promise.resolve();
		expect(opened).toHaveLength(2);
		expect(subscription.current.error).toBe(again);
	});

	test('a page that arrives after a reset allows the next reset', async () => {
		const { live, opened, subscription } = start();
		live().fail(invalidCursor());
		await Promise.resolve();
		live().deliver(pagesOf(['fresh']));
		live().fail(invalidCursor());
		await Promise.resolve();
		expect(opened).toHaveLength(3);
		expect(subscription.current.error).toBeUndefined();
	});

	test('any other error is delivered beside the rows already shown, and the next page clears it', async () => {
		const { live, opened, subscription, onarrival } = start();
		live().deliver(pagesOf(['kept']));
		const refused = new Error('Server Error');
		live().fail(refused);
		expect(subscription.current).toMatchObject({ results: ['kept'], error: refused });
		await Promise.resolve();
		expect(onarrival).toHaveBeenCalledTimes(2);
		expect(opened).toHaveLength(1);
		live().deliver(pagesOf(['kept', 'more']));
		expect(subscription.current.error).toBeUndefined();
	});

	test('a client that refuses to subscribe leaves its error readable', () => {
		const refused = new Error('closed');
		const client = {
			onPaginatedUpdate_experimental: vi.fn(() => {
				assert.fail(refused);
			}) as unknown as Subscribe
		};
		const subscription = new PageSubscription(client, list, {} as never, 50);
		const stop = subscription.start(vi.fn(), vi.fn());
		expect(subscription.current.error).toBe(refused);
		expect(stop).not.toThrow();
	});

	test('nothing arrives or resubscribes once stopped', async () => {
		const { live, opened, onarrival, stop } = start();
		live().fail(invalidCursor());
		stop();
		await Promise.resolve();
		live().deliver(pagesOf(['late']));
		expect(opened).toHaveLength(1);
		expect(opened[0]?.unsubscribe).toHaveBeenCalledOnce();
		expect(onarrival).not.toHaveBeenCalled();
	});
});
