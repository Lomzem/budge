import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, expect, test, vi } from 'vitest';

import type { Id } from '$convex/_generated/dataModel';

interface Subscription {
	readonly query: string;
	readonly args: () => unknown;
}

const server = {
	month: undefined as unknown,
	subscriptions: [] as Subscription[]
};

vi.mock('convex-svelte', () => ({
	useQuery: (query: FunctionReference<'query'>, args: () => unknown) => {
		server.subscriptions.push({ query: getFunctionName(query), args });
		return {
			get data() {
				return server.month;
			}
		};
	}
}));

const { CurrentMonthAvailable } = await import('./availableNow.svelte');

const groceries = 'cat_groceries' as Id<'categories'>;
const oldGym = 'cat_old_gym' as Id<'categories'>;
const elsewhere = 'cat_elsewhere' as Id<'categories'>;

afterEach(() => {
	server.month = undefined;
	server.subscriptions = [];
});

test('asks for the month that holds today, whichever month the Budget shows', () => {
	const budget = { today: '2026-03-14', month: '2026-01' };
	new CurrentMonthAvailable(budget);
	const [subscription] = server.subscriptions;
	expect(subscription?.query).toBe('budget/functions:month');
	expect(subscription?.args()).toEqual({ month: '2026-03', today: '2026-03-14' });
	budget.today = '2026-04-01';
	expect(subscription?.args()).toEqual({ month: '2026-04', today: '2026-04-01' });
});

test('gives the balance of shown and hidden Categories and the Uncategorized count', () => {
	server.month = {
		groups: [{ categories: [{ id: groceries, available: -1_250 }] }],
		hidden: [{ id: oldGym, available: 0 }],
		uncategorizedCount: 3
	};
	const available = new CurrentMonthAvailable({ today: '2026-03-14' });
	expect(available.of(groceries)).toBe(-1_250);
	expect(available.of(oldGym)).toBe(0);
	expect(available.of(elsewhere)).toBeUndefined();
	expect(available.uncategorizedCount).toBe(3);
});

test('has no balances to give before the Budget loads', () => {
	const available = new CurrentMonthAvailable({ today: '2026-03-14' });
	expect(available.of(groceries)).toBeUndefined();
	expect(available.uncategorizedCount).toBe(0);
});
