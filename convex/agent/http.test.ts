import { describe, expect, test, vi } from 'vitest';

import { api } from '../_generated/api';
import {
	agentGet,
	agentKey,
	agentKeyFingerprint,
	startBudget,
	useAgentKey,
	useOwnerEnv,
	type Backend
} from '../test.helper';

useOwnerEnv();
useAgentKey();

describe('the Agent Key', () => {
	test('admits a request that carries it', async () => {
		const { t } = await startBudget({ accounts: { Checking: ['cash', 120_000] } });

		const response = await agentGet(t, '/agent/accounts');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			accounts: [
				{
					id: expect.any(String) as unknown,
					name: 'Checking',
					kind: 'cash',
					balance: 1200,
					lastReconciledOn: null
				}
			]
		});
	});

	test.each([
		['no key', null],
		['a different key', 'agent-key-other-not-real'],
		['the fingerprint instead of the key', agentKeyFingerprint]
	])('refuses a request with %s', async (_, key) => {
		const { t } = await startBudget({ accounts: { Checking: ['cash', 120_000] } });

		const response = await agentGet(t, '/agent/accounts', key);

		expect(response.status).toBe(401);
		expect(await response.text()).toBe('');
	});

	test('refuses every key while agent access is off', async () => {
		vi.stubEnv('BUDGE_AGENT_KEY_SHA256', undefined);
		const { t } = await startBudget({ accounts: { Checking: ['cash', 120_000] } });

		expect((await agentGet(t, '/agent/accounts')).status).toBe(401);
	});

	test('refuses a request with a malformed authorization header', async () => {
		const { t } = await startBudget();

		const response = await t.fetch('/agent/accounts', {
			method: 'GET',
			headers: { authorization: agentKey }
		});

		expect(response.status).toBe(401);
	});
});

describe('the agent budget read', () => {
	async function rentBudget() {
		const backend = await startBudget({
			accounts: { Checking: ['cash', 120_000] },
			groups: { Bills: ['Rent'] }
		});
		const { owner, accounts, categories } = backend;
		await owner.mutation(api.categories.functions.setTarget, {
			categoryId: categories.Rent,
			target: { kind: 'monthly', amount: 60_000, mode: 'refill' }
		});
		await owner.mutation(api.budget.functions.setAssigned, {
			month: '2026-08',
			categoryId: categories.Rent,
			amount: 50_000
		});
		await owner.mutation(api.transactions.functions.create, {
			accountId: accounts.Checking,
			date: '2026-08-05',
			amount: -12_345,
			payee: 'Landlord',
			categoryId: categories.Rent,
			memo: ''
		});
		return backend;
	}

	test('reports the month in dollars', async () => {
		const { t, owner, accounts, categories, readyToAssignId } = await rentBudget();
		await owner.mutation(api.budget.functions.setAssigned, {
			month: '2026-09',
			categoryId: categories.Rent,
			amount: 65_000
		});
		await owner.mutation(api.transactions.functions.create, {
			accountId: accounts.Checking,
			date: '2026-09-05',
			amount: -10_000,
			payee: 'Landlord',
			categoryId: categories.Rent,
			memo: ''
		});

		const response = await agentGet(t, '/agent/budget?month=2026-09&today=2026-09-20');

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			month: '2026-09',
			readyToAssign: { id: readyToAssignId, amount: 50, uncategorized: 0 },
			uncategorizedCount: 0,
			groups: [
				{
					name: 'Bills',
					assigned: 650,
					activity: -100,
					available: 926.55,
					categories: [
						{
							id: categories.Rent,
							name: 'Rent',
							priorAvailable: 376.55,
							assigned: 650,
							activity: -100,
							available: 926.55,
							target: {
								definition: { kind: 'monthly', amount: 600, mode: 'refill' },
								needed: 0
							},
							history: {
								lastMonthAssigned: 500,
								lastMonthSpent: 123.45,
								avgAssigned: 500,
								avgSpent: 123.45,
								overfunded: 326.55
							}
						}
					]
				}
			]
		});
	});

	test.each([
		['a month that is not YYYY-MM', '/agent/budget?month=August&today=2026-08-20', 'month must'],
		['a missing month', '/agent/budget?today=2026-08-20', 'month must'],
		['an impossible date', '/agent/budget?month=2026-08&today=2026-02-30', 'today must'],
		['a missing date', '/agent/budget?month=2026-08', 'today must'],
		[
			'an unknown parameter',
			'/agent/budget?month=2026-08&today=2026-08-20&accountId=x',
			'Unknown parameter accountId'
		]
	])('refuses %s with a plain message', async (_, path, mention) => {
		const { t } = await startBudget();

		const response = await agentGet(t, path);

		expect(response.status).toBe(400);
		expect(await response.text()).toContain(mention);
	});
});

describe('the agent Category read', () => {
	test('lists every normal Group and Category in Budget order with its own hidden flag', async () => {
		const { t, owner, groups, categories, readyToAssignId } = await startBudget({
			accounts: { Visa: ['creditCard', 0] },
			groups: { Bills: ['Rent', 'Power', 'Water'], Fun: ['Games'], Archive: ['Gym'], Empty: [] }
		});
		await owner.mutation(api.categories.functions.remove, {
			categoryId: categories.Power,
			destinationId: categories.Water
		});
		await owner.mutation(api.categories.functions.moveGroup, { groupId: groups.Fun, index: 0 });
		await owner.mutation(api.categories.functions.setGroupHidden, {
			groupId: groups.Archive,
			hidden: true
		});
		await owner.mutation(api.categories.functions.setGroupHidden, {
			groupId: groups.Empty,
			hidden: true
		});
		await owner.mutation(api.categories.functions.setHidden, {
			categoryId: categories.Water,
			hidden: true
		});

		const response = await agentGet(t, '/agent/categories');

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			readyToAssignId,
			groups: [
				{
					id: groups.Fun,
					name: 'Fun',
					hidden: false,
					position: 0,
					categories: [{ id: categories.Games, name: 'Games', hidden: false, position: 0 }]
				},
				{
					id: groups.Bills,
					name: 'Bills',
					hidden: false,
					position: 1,
					categories: [
						{ id: categories.Rent, name: 'Rent', hidden: false, position: 0 },
						{ id: categories.Water, name: 'Water', hidden: true, position: 1 }
					]
				},
				{
					id: groups.Archive,
					name: 'Archive',
					hidden: true,
					position: 2,
					categories: [{ id: categories.Gym, name: 'Gym', hidden: false, position: 0 }]
				},
				{ id: groups.Empty, name: 'Empty', hidden: true, position: 3, categories: [] }
			]
		});
	});

	test('refuses a query parameter with a plain message', async () => {
		const { t } = await startBudget();

		const response = await agentGet(t, '/agent/categories?hidden=true');

		expect(response.status).toBe(400);
		expect(await response.text()).toContain('Unknown parameter hidden');
	});

	test('refuses a request without the Agent Key', async () => {
		const { t } = await startBudget();

		const response = await agentGet(t, '/agent/categories', null);

		expect(response.status).toBe(401);
		expect(await response.text()).toBe('');
	});
});

describe('the agent Transactions read', () => {
	async function checkingHistory() {
		const backend = await startBudget({
			accounts: { Checking: ['cash', 100_000], Savings: ['cash', 50_000] },
			groups: { Everyday: ['Groceries', 'Dining'] }
		});
		const { owner, accounts, categories } = backend;
		const spend = { accountId: accounts.Checking, memo: '' };
		await owner.mutation(api.transactions.functions.create, {
			...spend,
			date: '2026-08-10',
			amount: -6_789,
			payee: 'Corner Grocer',
			categoryId: categories.Groceries,
			memo: 'weekly shop'
		});
		await owner.mutation(api.transactions.functions.create, {
			...spend,
			date: '2026-08-12',
			amount: -10_000,
			payee: 'Market Hall',
			splits: [
				{ categoryId: categories.Groceries, amount: -6_000, memo: 'produce' },
				{ categoryId: categories.Dining, amount: -4_000, memo: '' }
			]
		});
		await owner.mutation(api.transactions.functions.create, {
			...spend,
			date: '2026-08-14',
			amount: -20_000,
			payee: '',
			transferAccountId: accounts.Savings
		});
		await owner.mutation(api.imports.functions.commit, {
			accountId: accounts.Checking,
			source: 'csv',
			rows: [{ date: '2026-08-16', amount: -450, bankText: 'SAMPLE COFFEE 0042' }]
		});
		return backend;
	}

	async function readPage(t: Backend, path: string) {
		const response = await agentGet(t, path);
		expect(response.status).toBe(200);
		return (await response.json()) as {
			transactions: { payee: string | null; kind: string }[];
			nextCursor: string | null;
		};
	}

	test('lists an Account newest first in dollars, naming every kind of row', async () => {
		const { t, accounts, categories, readyToAssignId } = await checkingHistory();

		const response = await agentGet(t, `/agent/transactions?accountId=${accounts.Checking}`);

		expect(response.status).toBe(200);
		const checking = { id: accounts.Checking, name: 'Checking' };
		const groceries = { id: categories.Groceries, name: 'Groceries' };
		const base = {
			revision: expect.any(String) as unknown,
			account: checking,
			memo: null,
			splits: [],
			bankText: [],
			transferAccount: null
		};
		expect(await response.json()).toEqual({
			transactions: [
				{
					...base,
					id: expect.any(String) as unknown,
					date: '2026-08-16',
					kind: 'normal',
					payee: 'SAMPLE COFFEE 0042',
					category: null,
					amount: -4.5,
					cleared: true,
					reconciled: false,
					approved: false,
					bankText: ['SAMPLE COFFEE 0042']
				},
				{
					...base,
					id: expect.any(String) as unknown,
					date: '2026-08-14',
					kind: 'transfer',
					payee: null,
					category: null,
					amount: -200,
					cleared: false,
					reconciled: false,
					approved: true,
					transferAccount: { id: accounts.Savings, name: 'Savings' }
				},
				{
					...base,
					id: expect.any(String) as unknown,
					date: '2026-08-12',
					kind: 'split',
					payee: 'Market Hall',
					category: null,
					amount: -100,
					cleared: false,
					reconciled: false,
					approved: true,
					splits: [
						{ category: groceries, amount: -60, memo: 'produce' },
						{ category: { id: categories.Dining, name: 'Dining' }, amount: -40, memo: null }
					]
				},
				{
					...base,
					id: expect.any(String) as unknown,
					date: '2026-08-10',
					kind: 'normal',
					payee: 'Corner Grocer',
					category: groceries,
					amount: -67.89,
					memo: 'weekly shop',
					cleared: false,
					reconciled: false,
					approved: true
				},
				{
					...base,
					id: expect.any(String) as unknown,
					date: '2026-08-01',
					kind: 'startingBalance',
					payee: 'Starting Balance',
					category: { id: readyToAssignId, name: 'Ready to Assign' },
					amount: 1000,
					cleared: true,
					reconciled: false,
					approved: true
				}
			],
			nextCursor: null
		});
	});

	test('pages with a cursor until the last page', async () => {
		const { t, accounts } = await checkingHistory();
		const path = `/agent/transactions?accountId=${accounts.Checking}&limit=3`;

		const first = await readPage(t, path);
		expect(first.transactions.map((row) => row.kind)).toEqual(['normal', 'transfer', 'split']);
		expect(first.nextCursor).toEqual(expect.any(String));

		const second = await readPage(
			t,
			`${path}&cursor=${encodeURIComponent(first.nextCursor ?? '')}`
		);
		expect(second.transactions.map((row) => row.payee)).toEqual([
			'Corner Grocer',
			'Starting Balance'
		]);
		expect(second.nextCursor).toBeNull();
	});

	test.each([
		['uncategorized=true', ['SAMPLE COFFEE 0042']],
		['approval=unapproved', ['SAMPLE COFFEE 0042']],
		['search=grocer', ['Corner Grocer']],
		['from=2026-08-11&to=2026-08-13', ['Market Hall']]
	])('narrows the list with %s', async (filter, payees) => {
		const { t } = await checkingHistory();

		const page = await readPage(t, `/agent/transactions?${filter}`);

		expect(page.transactions.map((row) => row.payee)).toEqual(payees);
	});

	test('finds split Transactions by a Category one of their lines is in', async () => {
		const { t, categories } = await checkingHistory();

		const page = await readPage(
			t,
			`/agent/transactions?categoryId=${categories.Dining}&splitLines=true`
		);

		expect(page.transactions.map((row) => row.payee)).toEqual(['Market Hall']);
	});

	test.each([
		['a date that is not YYYY-MM-DD', 'from=08/01/2026', 'from must'],
		['a limit of zero', 'limit=0', 'limit must'],
		['a limit above 100', 'limit=101', 'limit must'],
		['a limit that is not a number', 'limit=ten', 'limit must'],
		['an unknown approval', 'approval=maybe', 'approval must'],
		['uncategorized other than true', 'uncategorized=yes', 'uncategorized accepts'],
		['a Category and uncategorized together', 'categoryId=CATEGORY&uncategorized=true', 'not both'],
		['split lines without a Category', 'splitLines=true', 'splitLines=true needs'],
		['a malformed Account ID', 'accountId=not-an-id', 'No Account has'],
		['an Account ID as the Category', 'categoryId=ACCOUNT', 'No Category has'],
		['an unknown parameter', 'month=2026-08', 'Unknown parameter month']
	])('refuses %s with a plain message', async (_, query, mention) => {
		const { t, accounts, categories } = await startBudget({
			accounts: { Checking: ['cash', 100_000] },
			groups: { Everyday: ['Groceries'] }
		});
		const filled = query
			.replace('CATEGORY', categories.Groceries)
			.replace('ACCOUNT', accounts.Checking);

		const response = await agentGet(t, `/agent/transactions?${filled}`);

		expect(response.status).toBe(400);
		expect(await response.text()).toContain(mention);
	});

	test('refuses a Category that was removed', async () => {
		const { t, owner, categories } = await startBudget({
			groups: { Everyday: ['Groceries', 'Dining'] }
		});
		await owner.mutation(api.categories.functions.remove, {
			categoryId: categories.Dining,
			destinationId: categories.Groceries
		});

		const response = await agentGet(t, `/agent/transactions?categoryId=${categories.Dining}`);

		expect(response.status).toBe(400);
	});
});
