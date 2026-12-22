import { assert, describe, expect, test } from 'vitest';

import { api } from '../_generated/api';
import {
	agentGet,
	agentPost,
	agentPostText,
	startBudget,
	useAgentKey,
	useOwnerEnv,
	type Backend
} from '../test.helper';

useOwnerEnv();
useAgentKey();

async function storedRows(t: Backend) {
	return await t.run(async (ctx) => ({
		transactions: await ctx.db.query('transactions').collect(),
		payees: await ctx.db.query('payees').collect()
	}));
}

type StoredRows = Awaited<ReturnType<typeof storedRows>>;

function withApproval(rows: StoredRows, ids: readonly string[], approved: boolean): StoredRows {
	return {
		...rows,
		transactions: rows.transactions.map((transaction) =>
			ids.includes(transaction._id) ? { ...transaction, approved } : transaction
		)
	};
}

async function unapprovedIds(t: Backend) {
	const response = await agentGet(t, '/agent/transactions?approval=unapproved');
	expect(response.status).toBe(200);
	const { transactions } = (await response.json()) as { transactions: { id: string }[] };
	return transactions.map(({ id }) => id).toSorted();
}

async function reviewQueue() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 100_000] },
		groups: { Everyday: ['Groceries'] }
	});
	const { t, owner, accounts, categories } = backend;
	const spend = { accountId: accounts.Checking, categoryId: categories.Groceries };
	const shop = await owner.mutation(api.transactions.functions.create, {
		...spend,
		date: '2026-08-03',
		amount: -6_789,
		payee: 'Corner Grocer',
		memo: 'weekly shop',
		rememberCategory: true
	});
	const reconciled = await owner.mutation(api.transactions.functions.create, {
		...spend,
		date: '2026-08-04',
		amount: -2_000,
		payee: 'Market Hall',
		memo: ''
	});
	await owner.mutation(api.imports.functions.commit, {
		accountId: accounts.Checking,
		source: 'csv',
		rows: [
			{ date: '2026-08-16', amount: -450, bankText: 'SAMPLE COFFEE 0042' },
			{ date: '2026-08-17', amount: -1_200, bankText: 'SAMPLE BAKERY 0007' }
		]
	});
	const [coffee, bakery] = await t.run(
		async (ctx) =>
			await ctx.db
				.query('transactions')
				.withIndex('by_approved_date', (q) => q.eq('approved', false))
				.collect()
	);
	assert(coffee && bakery, 'the import adds two Unapproved Transactions');
	await t.run(async (ctx) => {
		await ctx.db.patch('transactions', reconciled, { cleared: 'reconciled' });
		await ctx.db.patch('transactions', bakery._id, { bankChange: true });
	});
	return { ...backend, ids: { shop, reconciled, coffee: coffee._id, bakery: bakery._id } };
}

type ReviewQueue = Awaited<ReturnType<typeof reviewQueue>>;

function setApproval(t: Backend, transactionIds: readonly string[], approved: boolean) {
	return agentPost(t, '/agent/transactions/approval', { transactionIds, approved });
}

async function approval(t: Backend, transactionIds: readonly string[], approved: boolean) {
	const response = await setApproval(t, transactionIds, approved);
	expect(response.status, await response.clone().text()).toBe(200);
	expect(response.headers.get('content-type')).toBe('application/json');
	return (await response.json()) as unknown;
}

describe('approving Transactions through the agent', () => {
	test('approves and unapproves a batch, changing nothing but approval', async () => {
		const { t, ids } = await reviewQueue();
		const start = await storedRows(t);

		expect(await approval(t, [ids.coffee, ids.bakery], true)).toEqual({
			approved: true,
			updatedCount: 2,
			transactionIds: [ids.coffee, ids.bakery]
		});
		const approved = withApproval(start, [ids.coffee, ids.bakery], true);
		expect(await storedRows(t)).toEqual(approved);
		expect(await unapprovedIds(t)).toEqual([]);

		expect(await approval(t, [ids.shop, ids.coffee], false)).toEqual({
			approved: false,
			updatedCount: 2,
			transactionIds: [ids.shop, ids.coffee]
		});
		expect(await storedRows(t)).toEqual(withApproval(approved, [ids.shop, ids.coffee], false));
		expect(await unapprovedIds(t)).toEqual([ids.shop, ids.coffee].toSorted());
	});

	test('counts only the Transactions whose approval changes', async () => {
		const { t, ids } = await reviewQueue();
		await t.run(async (ctx) => {
			await ctx.db.patch('transactions', ids.shop, { approved: undefined });
		});
		const start = await storedRows(t);
		expect(start.transactions.find(({ _id }) => _id === ids.shop)).not.toHaveProperty('approved');

		expect(await approval(t, [ids.shop, ids.reconciled], true)).toMatchObject({ updatedCount: 0 });
		expect(await approval(t, [ids.coffee], false)).toMatchObject({ updatedCount: 0 });
		expect(await storedRows(t)).toEqual(start);

		expect(await approval(t, [ids.shop, ids.coffee], true)).toMatchObject({ updatedCount: 1 });
		expect(await storedRows(t)).toEqual(withApproval(start, [ids.coffee], true));
	});

	test('refuses to unapprove a batch with a Reconciled Transaction and changes nothing', async () => {
		const { t, ids } = await reviewQueue();
		const start = await storedRows(t);

		const response = await setApproval(t, [ids.shop, ids.reconciled], false);

		expect(response.status).toBe(400);
		expect(response.headers.get('content-type')).toBe('text/plain');
		expect(await response.text()).toBe(
			'transactionIds[1] names a Reconciled Transaction, which cannot be unapproved.'
		);
		expect(await storedRows(t)).toEqual(start);
	});
});

describe('a refused approval request', () => {
	const body = (transactionIds: unknown, fields: Record<string, unknown> = {}) =>
		JSON.stringify({ transactionIds, approved: true, ...fields });

	test.each<[string, (q: ReviewQueue) => string, string]>([
		['a body that is not JSON', () => '{"approved": ', 'The request body must be JSON.'],
		[
			'an unknown field',
			({ ids }) => body([ids.coffee], { note: 'x' }),
			'The request has unknown field note.'
		],
		[
			'approved that is not true or false',
			({ ids }) => body([ids.coffee], { approved: 'yes' }),
			'approved must be true or false.'
		],
		[
			'no approved',
			({ ids }) => JSON.stringify({ transactionIds: [ids.coffee] }),
			'approved must be true or false.'
		],
		[
			'transactionIds that is not a list',
			({ ids }) => body(ids.coffee),
			'transactionIds must list 1 to 100 Transaction IDs.'
		],
		['no Transaction IDs', () => body([]), 'transactionIds must list 1 to 100 Transaction IDs.'],
		[
			'more than 100 Transaction IDs',
			() => body(Array.from({ length: 101 }, (_, index) => `id-${String(index)}`)),
			'transactionIds must list 1 to 100 Transaction IDs.'
		],
		[
			'a Transaction ID that is not text',
			({ ids }) => body([ids.coffee, 42]),
			'transactionIds[1] must be non-empty text.'
		],
		[
			'a repeated Transaction ID',
			({ ids }) => body([ids.coffee, ids.bakery, ids.coffee]),
			'transactionIds[2] repeats transactionIds[0].'
		],
		[
			'an ID that names no Transaction',
			({ ids, accounts }) => body([ids.coffee, accounts.Checking]),
			'transactionIds[1] names no Transaction.'
		]
	])('refuses %s and changes nothing', async (_, request, message) => {
		const queue = await reviewQueue();
		const start = await storedRows(queue.t);

		const response = await agentPostText(queue.t, '/agent/transactions/approval', request(queue));

		expect(response.status).toBe(400);
		expect(response.headers.get('content-type')).toBe('text/plain');
		expect(await response.text()).toContain(message);
		expect(await storedRows(queue.t)).toEqual(start);
	});

	test('refuses a body over 64 KiB with 413 before changing anything', async () => {
		const { t, ids } = await reviewQueue();
		const start = await storedRows(t);

		const response = await agentPostText(
			t,
			'/agent/transactions/approval',
			body([ids.coffee]) + ' '.repeat(65_536)
		);

		expect(response.status).toBe(413);
		expect(await response.text()).toContain('larger than 64 KiB');
		expect(await storedRows(t)).toEqual(start);
	});

	test('refuses a request without the Agent Key', async () => {
		const { t, ids } = await reviewQueue();
		const start = await storedRows(t);

		const response = await agentPostText(
			t,
			'/agent/transactions/approval',
			body([ids.coffee]),
			null
		);

		expect(response.status).toBe(401);
		expect(await response.text()).toBe('');
		expect(await storedRows(t)).toEqual(start);
	});
});
