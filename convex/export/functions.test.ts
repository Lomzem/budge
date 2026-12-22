import { describe, expect, test } from 'vitest';

import { readAllPages } from '../../src/lib/features/export/domain/pages';
import { api } from '../_generated/api';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import schema from '../schema';
import { newBackend, useOwnerEnv } from '../test.helper';

useOwnerEnv();

const sealedToken = 'v1.synthetic-iv.synthetic-sealed-token';

async function seedEveryTable(ctx: MutationCtx) {
	await ctx.db.insert('settings', { cutoverDate: '2026-08-01' });
	const accountId = await ctx.db.insert('accounts', {
		name: 'Checking',
		kind: 'cash',
		position: 0
	});
	const groupId = await ctx.db.insert('categoryGroups', {
		name: 'Bills',
		position: 0,
		kind: 'normal'
	});
	const categoryId = await ctx.db.insert('categories', {
		groupId,
		name: 'Rent',
		position: 0,
		kind: 'normal',
		target: { kind: 'monthly', amount: 120_000, mode: 'refill' }
	});
	await ctx.db.insert('assignments', { month: '2026-08', categoryId, amount: 120_000 });
	const payeeId = await ctx.db.insert('payees', { name: 'Landlord', lastCategoryId: categoryId });
	await ctx.db.insert('payeeRenames', { bankText: 'SAMPLE LANDLORD RENT', payeeId });
	const transactionId = await ctx.db.insert('transactions', {
		accountId,
		date: '2026-08-02',
		amount: -120_000,
		payeeId,
		split: true,
		memo: 'August',
		cleared: 'cleared'
	});
	const connectionId = await ctx.db.insert('bankConnections', {
		name: 'Sample Bank',
		status: 'ok',
		lastSyncedAt: Date.parse('2026-08-03T12:00:00Z'),
		provider: {
			kind: 'plaid',
			itemId: 'item-synthetic-1',
			encryptedToken: sealedToken,
			cursor: 'cursor-synthetic-1'
		}
	});
	await ctx.db.insert('connectionAccounts', {
		connectionId,
		externalId: 'account-synthetic-checking',
		state: 'mapped',
		accountId
	});
	await ctx.db.insert('transactionSplits', {
		transactionId,
		categoryId,
		amount: -120_000,
		memo: 'Rent',
		date: '2026-08-02'
	});
	await ctx.db.insert('imports', {
		source: 'qfx',
		sourceId: 'SAMPLE-0001',
		accountId,
		date: '2026-08-02',
		amount: -120_000,
		bankText: 'SAMPLE LANDLORD RENT',
		transactionId,
		matched: true,
		state: 'linked'
	});
	const moveId = await ctx.db.insert('cutoverMoves', {
		from: '2026-07-01',
		to: '2026-08-01',
		fingerprint: 'synthetic-fingerprint',
		state: 'applied',
		startingBalances: [
			{
				transactionId,
				before: null,
				after: {
					accountId,
					date: '2026-08-01',
					amount: -120_000,
					cleared: 'cleared',
					approved: true,
					kind: 'startingBalance'
				}
			}
		],
		assignments: [{ month: '2026-07', categoryId, amount: 120_000 }]
	});
	await ctx.db.insert('cutoverMoveHistory', {
		moveId,
		transactionId,
		transaction: { accountId, date: '2026-07-02', amount: -5_000, cleared: 'cleared' },
		lines: [],
		bankRows: []
	});
	await ctx.db.insert('agentProposals', {
		proposalId: 'proposal-1',
		changes: [
			{ transactionId, fromCategoryId: null, toCategoryId: categoryId, outcome: 'applied' }
		],
		createdGroups: [],
		createdCategories: []
	});
	await ctx.db.insert('monthlyTotals', {
		month: '2026-08',
		accountId,
		bucket: categoryId,
		amount: -120_000,
		count: 1
	});
}

const seededTables = [
	'settings',
	'accounts',
	'categoryGroups',
	'categories',
	'assignments',
	'payees',
	'payeeRenames',
	'transactions',
	'transactionSplits',
	'imports',
	'bankConnections',
	'connectionAccounts',
	'cutoverMoves',
	'cutoverMoveHistory',
	'agentProposals'
];

function keysAnywhere(value: unknown): string[] {
	if (Array.isArray(value)) return value.flatMap(keysAnywhere);
	if (value !== null && typeof value === 'object') {
		return Object.entries(value).flatMap(([key, inner]) => [key, ...keysAnywhere(inner)]);
	}
	return [];
}

type Owner = ReturnType<typeof newBackend>['owner'];

async function exportAll(owner: Owner, numItems = 2) {
	const exported: Record<string, unknown[]> = {};
	for (const table of await owner.query(api.export.functions.tables, {})) {
		exported[table] = await readAllPages(
			(paginationOpts) => owner.query(api.export.functions.page, { table, paginationOpts }),
			{ numItems }
		);
	}
	return exported;
}

describe('the export', () => {
	test('exports all tables except derived monthly totals, webhook caches and private assignment receipts', async () => {
		const { t, owner } = newBackend();
		await t.run(seedEveryTable);

		const exported = await exportAll(owner);

		expect(
			[...seededTables, 'monthlyTotals', 'webhookKeys', 'webhookKeyLookups', 'agentRequests'].sort()
		).toEqual(Object.keys(schema.tables).sort());
		expect(Object.keys(exported).sort()).toEqual([...seededTables].sort());
		for (const table of seededTables) {
			expect(exported[table], table).toHaveLength(1);
		}
		expect(exported.transactions?.[0]).toMatchObject({
			date: '2026-08-02',
			amount: -120_000,
			memo: 'August',
			cleared: 'cleared',
			split: true
		});
		const [splitTransaction] = exported.transactions as Doc<'transactions'>[];
		const [splitLine] = exported.transactionSplits as Doc<'transactionSplits'>[];
		expect(splitLine?.transactionId).toBe(splitTransaction?._id);
		const [splitLineCategory] = exported.categories as Doc<'categories'>[];
		expect(splitLine?.categoryId).toBe(splitLineCategory?._id);
		expect(exported.categories?.[0]).toMatchObject({
			target: { kind: 'monthly', amount: 120_000, mode: 'refill' }
		});
	});

	test('reads a table across pages without losing or repeating a row', async () => {
		const { t, owner } = newBackend();
		await t.run(async (ctx) => {
			for (const name of ['Grocer', 'Landlord', 'Utility', 'Cafe', 'Gym']) {
				await ctx.db.insert('payees', { name });
			}
		});

		const exported = await exportAll(owner, 2);

		expect((exported.payees as { name: string }[]).map((payee) => payee.name).sort()).toEqual([
			'Cafe',
			'Grocer',
			'Gym',
			'Landlord',
			'Utility'
		]);
	});

	test('splits a page too large to read at once, losing and repeating no row', async () => {
		const { t, owner } = newBackend();
		const memoNearADocumentsSizeLimit = 'x'.repeat(800_000);
		await t.run(async (ctx) => {
			const accountId = await ctx.db.insert('accounts', {
				name: 'Checking',
				kind: 'cash',
				position: 0
			});
			const memosOutweighingOnePagesByteLimit = 6;
			for (let day = 1; day <= memosOutweighingOnePagesByteLimit; day++) {
				await ctx.db.insert('transactions', {
					accountId,
					date: `2026-08-0${String(day)}`,
					amount: -day,
					memo: memoNearADocumentsSizeLimit,
					cleared: 'uncleared'
				});
			}
		});

		const exported = await exportAll(owner, 500);

		expect((exported.transactions as { amount: number }[]).map((row) => row.amount)).toEqual([
			-1, -2, -3, -4, -5, -6
		]);
	});

	test('refuses the rebuildable monthly totals', async () => {
		const { owner } = newBackend();

		await expect(
			owner.query(api.export.functions.page, {
				table: 'monthlyTotals',
				paginationOpts: { numItems: 10, cursor: null }
			})
		).rejects.toThrow();
	});

	test('holds no Bank Connection provider field or token', async () => {
		const { t, owner } = newBackend();
		await t.run(seedEveryTable);

		const keys = keysAnywhere(await exportAll(owner));

		expect(keys).not.toContain('provider');
		expect(keys.filter((key) => /token/i.test(key))).toEqual([]);
		expect(JSON.stringify(await exportAll(owner))).not.toContain(sealedToken);
	});

	test('lists an empty table as empty', async () => {
		const { owner } = newBackend();

		const exported = await exportAll(owner);

		expect(exported.accounts).toEqual([]);
		expect(exported.transactions).toEqual([]);
	});
});
