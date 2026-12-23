import { expect, test, vi } from 'vitest';

import type { Id } from '$convex/_generated/dataModel';

import type { Row } from './registerRows.svelte';

const checking = 'acc_checking' as Id<'accounts'>;
const savings = 'acc_savings' as Id<'accounts'>;
const groceries = 'cat_groceries' as Id<'categories'>;
const gifts = 'cat_gifts' as Id<'categories'>;
const deleted = 'cat_deleted' as Id<'categories'>;

vi.mock('$lib/features/accounts', () => ({
	getAccounts: () => ({
		all: [
			{ _id: checking, name: 'Checking', kind: 'cash' },
			{ _id: savings, name: 'Savings', kind: 'cash' }
		]
	})
}));
vi.mock('$lib/features/budget', () => ({ getAvailableNow: () => ({ of: () => 0 }) }));
vi.mock('$lib/features/shell', () => ({
	getShellQueries: () => ({
		categories: {
			data: {
				readyToAssignId: null,
				groups: [
					{
						name: 'Everyday',
						categories: [
							{ _id: groceries, name: 'Groceries' },
							{ _id: gifts, name: 'Gifts' }
						]
					}
				]
			}
		}
	})
}));

const { RowChoices } = await import('./rowChoices.svelte');

const row = (fields: Partial<Row> = {}) =>
	({
		accountId: checking,
		amount: -500,
		categoryId: groceries,
		categoryName: 'Groceries',
		startingBalance: false,
		...fields
	}) as Row;

const labels = (choices: ReturnType<InstanceType<typeof RowChoices>['for']>) =>
	choices.flatMap((entry) =>
		'group' in entry ? entry.choices.map(({ label }) => label) : [entry.label]
	);

test('offers each row its own Transfers, and keeps a saved Category that is no longer listed', () => {
	const choices = new RowChoices();
	expect(labels(choices.for(row()))).toEqual([
		'Uncategorized',
		'Groceries',
		'Gifts',
		'Transfer: Savings'
	]);
	expect(labels(choices.for(row({ accountId: savings })))).toContain('Transfer: Checking');
	expect(labels(choices.for(row({ startingBalance: true })))).toEqual([
		'Uncategorized',
		'Groceries',
		'Gifts'
	]);
	expect(
		labels(choices.for(row({ categoryId: deleted, categoryName: 'Old Category' }))).slice(0, 2)
	).toEqual(['Uncategorized', 'Old Category']);
});
