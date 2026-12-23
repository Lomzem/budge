import { render } from 'svelte/server';
import { assert, expect, test } from 'vitest';

import { api } from '$convex/_generated/api';
import { startBudget, useOwnerEnv } from '$convex/test.helper';
import ActivityLink from './activity-link.svelte';
import { filtersFromUrl, noFilters } from '$lib/features/transactions/domain/transactionFilters';

useOwnerEnv();

test('Activity links distinguish same-named cards and keep ordinary Categories in the viewed month', async () => {
	const { owner, accounts, categories } = await startBudget({
		accounts: { Rewards: ['creditCard', 0] },
		groups: { Everyday: ['Groceries'] }
	});
	const other = await owner.mutation(api.accounts.functions.create, {
		name: 'Rewards',
		kind: 'creditCard',
		startingBalance: 0
	});
	await owner.mutation(api.transactions.functions.create, {
		accountId: other,
		date: '2026-09-30',
		categoryId: categories.Groceries,
		amount: -500,
		payee: 'Market',
		memo: ''
	});

	const month = '2026-09';
	const { groups } = await owner.query(api.budget.functions.month, { month, today: '2026-10-03' });
	const links = groups
		.flatMap((g) => g.categories)
		.map((category) => {
			const { body } = render(ActivityLink, { props: { category, month } });
			const href = /href="([^"]+)"/.exec(body)?.[1];
			assert(href, body);
			const url = new URL(href.replaceAll('&amp;', '&'), 'https://budge.test');
			expect(url.pathname).toBe('/transactions');
			return { activity: category.activity, ...filtersFromUrl(url) };
		});
	const monthFilters = { ...noFilters, from: '2026-09-01', to: '2026-09-30' };
	expect(links).toContainEqual({ ...monthFilters, activity: 0, accountId: accounts.Rewards });
	expect(links).toContainEqual({ ...monthFilters, activity: 500, accountId: other });
	expect(links).toContainEqual({
		...monthFilters,
		activity: -500,
		categoryId: categories.Groceries
	});
});
