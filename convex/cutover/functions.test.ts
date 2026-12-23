import { afterEach, assert, beforeEach, describe, expect, test, vi } from 'vitest';

import { api, internal } from '../_generated/api';
import type { Doc, Id, TableNames } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { LATER_CUTOVER_READS } from './laterCutover';
import schema from '../schema';
import {
	newBackend,
	publicErrorCode,
	publicErrorMessage,
	startBudget,
	useOwnerEnv
} from '../test.helper';

useOwnerEnv();

describe('the cutover date', () => {
	test('is unset until the owner sets it', async () => {
		const { owner } = newBackend();

		expect(await owner.query(api.cutover.functions.get, {})).toEqual({ cutoverDate: null });

		await owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate: '2026-08-01' });
		expect(await owner.query(api.cutover.functions.get, {})).toEqual({ cutoverDate: '2026-08-01' });
	});

	test('must be a real date', async () => {
		const { owner } = newBackend();

		expect(
			await publicErrorCode(
				owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate: '2026-02-30' })
			)
		).toBe('INVALID_INPUT');
	});
});

type Backend = ReturnType<typeof newBackend>['t'];
type Owner = ReturnType<typeof newBackend>['owner'];

async function persisted(t: Backend) {
	return await t.run(async (ctx) => {
		const tables: Record<string, unknown[]> = {};
		for (const table of Object.keys(schema.tables) as TableNames[]) {
			tables[table] = await ctx.db.query(table).collect();
		}
		return tables;
	});
}

async function septemberBudget() {
	const budget = await startBudget({
		cutoverDate: '2026-09-01',
		accounts: { Checking: ['cash', 100_000], Card: ['creditCard', -20_000] },
		groups: { Everyday: ['Groceries', 'Dining'] }
	});
	const { owner, accounts, categories } = budget;
	const record = (fields: {
		accountId: Id<'accounts'>;
		date: string;
		amount: number;
		payee: string;
		categoryId?: Id<'categories'>;
		transferAccountId?: Id<'accounts'>;
		splits?: { categoryId: Id<'categories'>; amount: number; memo: string }[];
	}) => owner.mutation(api.transactions.functions.create, { memo: '', ...fields });

	const groceries = await record({
		accountId: accounts.Checking,
		date: '2026-09-10',
		amount: -12_000,
		payee: 'Corner Grocer',
		categoryId: categories.Groceries
	});
	await owner.mutation(api.transactions.functions.setCleared, {
		transactionId: groceries,
		cleared: true
	});
	await owner.mutation(api.imports.functions.commit, {
		accountId: accounts.Checking,
		source: 'csv',
		rows: [{ date: '2026-10-05', amount: -4_500, bankText: 'SAMPLE COFFEE CART' }]
	});
	const { balance } = await owner.query(api.accounts.functions.clearedBalance, {
		accountId: accounts.Checking
	});
	await owner.mutation(api.accounts.functions.reconcile, {
		accountId: accounts.Checking,
		balance,
		date: '2026-10-06'
	});
	await record({
		accountId: accounts.Checking,
		date: '2026-10-15',
		amount: -10_000,
		payee: '',
		transferAccountId: accounts.Card
	});
	await record({
		accountId: accounts.Card,
		date: '2026-10-20',
		amount: -9_000,
		payee: 'Night Market',
		categoryId: categories.Dining
	});
	await record({
		accountId: accounts.Checking,
		date: '2026-10-25',
		amount: -8_000,
		payee: 'Big Box',
		splits: [
			{ categoryId: categories.Groceries, amount: -5_000, memo: '' },
			{ categoryId: categories.Dining, amount: -3_000, memo: '' }
		]
	});
	await record({
		accountId: accounts.Checking,
		date: '2026-11-05',
		amount: -3_000,
		payee: 'Corner Grocer',
		categoryId: categories.Groceries
	});
	const assign = (month: string, categoryId: Id<'categories'>, amount: number) =>
		owner.mutation(api.budget.functions.setAssigned, { month, categoryId, amount });
	await assign('2026-09', categories.Groceries, 15_000);
	await assign('2026-10', categories.Dining, 10_000);
	await assign('2026-11', categories.Groceries, 5_000);
	return budget;
}

const today = '2026-11-13';

interface FingerprintCase {
	owner: ReturnType<typeof newBackend>['owner'];
	accounts: Readonly<Record<'Checking' | 'Savings', Id<'accounts'>>>;
	checking: Id<'transactions'>;
	savings: Id<'transactions'>;
	entry: (
		account: 'Checking' | 'Savings',
		date: string,
		amount: number
	) => {
		accountId: Id<'accounts'>;
		date: string;
		amount: number;
		payee: string;
		memo: string;
	};
	readyToAssignId: Id<'categories'>;
}

describe('previewing a later cutover date', () => {
	test('folds each Account’s earlier Transactions into a Starting Balance on the new date, shows the budget it leaves, and changes nothing', async () => {
		const { t, owner, categories } = await septemberBudget();
		const before = await persisted(t);

		const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
			cutoverDate: '2026-11-01',
			today
		});

		assert(preview.kind === 'ready', `expected a ready preview, got ${preview.kind}`);
		expect(preview).toMatchObject({ from: '2026-09-01', to: '2026-11-01' });
		type FoldedTransaction = (typeof preview.accounts)[number]['transactions'][number];
		const foldedRow = (row: FoldedTransaction) => [
			row.date,
			row.amount,
			row.fromBank ? 'bank' : 'by hand',
			row.cleared
		];
		const folded = preview.accounts.map((account) => ({
			name: account.name,
			startingBalance: account.startingBalance,
			transactions: account.transactions.map(foldedRow),
			proposedStartingBalance: account.proposedStartingBalance
		}));
		expect(folded).toEqual([
			{
				name: 'Checking',
				startingBalance: { amount: 100_000, date: '2026-09-01', cleared: 'reconciled' },
				transactions: [
					['2026-09-10', -12_000, 'by hand', 'reconciled'],
					['2026-10-05', -4_500, 'bank', 'reconciled'],
					['2026-10-15', -10_000, 'by hand', 'uncleared'],
					['2026-10-25', -8_000, 'by hand', 'uncleared']
				],
				proposedStartingBalance: 65_500
			},
			{
				name: 'Card',
				startingBalance: { amount: -20_000, date: '2026-09-01', cleared: 'cleared' },
				transactions: [
					['2026-10-15', 10_000, 'by hand', 'uncleared'],
					['2026-10-20', -9_000, 'by hand', 'uncleared']
				],
				proposedStartingBalance: -19_000
			}
		]);
		expect(preview.cautions).toEqual(
			expect.arrayContaining([
				{ kind: 'reconciled', accountName: 'Checking', count: 2, total: -16_500 },
				{ kind: 'uncleared', accountName: 'Checking', count: 2, total: -18_000 },
				{ kind: 'uncleared', accountName: 'Card', count: 2, total: 1_000 }
			])
		);
		expect(preview.cautions).toHaveLength(3);
		const { categories: changed, ...budget } = preview.budget;
		expect(budget).toEqual({
			month: '2026-11',
			readyToAssign: { before: 65_500, after: 60_500 },
			removedAssignments: { count: 2, total: 25_000, months: ['2026-09', '2026-10'] }
		});
		expect(changed.map((c) => [c.name, c.before, c.after])).toEqual([
			['Card', -1_000, 0],
			['Groceries', 0, 2_000],
			['Dining', -2_000, 0]
		]);
		expect(changed.find((c) => c.name === 'Groceries')?.categoryId).toBe(categories.Groceries);

		expect(await persisted(t)).toEqual(before);
		expect(await owner.query(api.cutover.functions.get, {})).toEqual({ cutoverDate: '2026-09-01' });
	});

	test('names what must be resolved first, and works out no balance for an Account it touches', async () => {
		const { t, owner, accounts } = await startBudget({
			cutoverDate: '2026-09-01',
			accounts: {
				Checking: ['cash', 100_000],
				Savings: ['cash', 50_000],
				Wallet: ['cash', 2_000]
			}
		});
		const changed = await owner.mutation(api.transactions.functions.create, {
			accountId: accounts.Checking,
			date: '2026-10-02',
			amount: -2_500,
			payee: 'Corner Grocer',
			memo: ''
		});
		const early = await t.run(async (ctx) => {
			await ctx.db.insert('imports', {
				source: 'plaid',
				accountId: accounts.Checking,
				date: '2026-10-03',
				amount: -2_700,
				bankText: 'SAMPLE CORNER GROCER',
				transactionId: changed,
				matched: true,
				state: 'changed'
			});
			const savingsSide = await ctx.db.insert('transactions', {
				accountId: accounts.Savings,
				date: '2026-10-31',
				amount: -5_000,
				cleared: 'uncleared',
				approved: true
			});
			const late = await ctx.db.insert('transactions', {
				accountId: accounts.Checking,
				date: '2026-11-02',
				amount: 5_000,
				cleared: 'uncleared',
				approved: true,
				transferTransactionId: savingsSide
			});
			await ctx.db.patch('transactions', savingsSide, { transferTransactionId: late });
			return savingsSide;
		});
		await t.mutation(internal.maintenance.migrations.backfillDerivedFields, { cursor: null });
		await t.mutation(internal.maintenance.migrations.rebuildMonthlyTotals, {});
		const before = await persisted(t);

		const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
			cutoverDate: '2026-11-01',
			today
		});

		assert(preview.kind === 'blocked', `expected a blocked preview, got ${preview.kind}`);
		expect(preview.mustResolve).toEqual([
			{
				kind: 'bankChange',
				accountId: accounts.Checking,
				transactionId: changed,
				accountName: 'Checking',
				date: '2026-10-02',
				amount: -2_500,
				payeeName: 'Corner Grocer'
			},
			{
				kind: 'transferAcrossDate',
				accountId: accounts.Savings,
				transactionId: early,
				accountName: 'Savings',
				date: '2026-10-31',
				amount: -5_000,
				otherAccountName: 'Checking',
				otherDate: '2026-11-02'
			}
		]);
		expect(
			preview.accounts.map((account) => [account.name, account.proposedStartingBalance])
		).toEqual([
			['Checking', null],
			['Savings', null],
			['Wallet', 2_000]
		]);
		expect(preview).not.toHaveProperty('budget');
		expect(preview).not.toHaveProperty('fingerprint');
		expect(await persisted(t)).toEqual(before);
	});

	test('counts a Starting Balance dated after the new date as something to resolve', async () => {
		const { owner, accounts } = await startBudget({
			cutoverDate: '2026-09-01',
			accounts: { Checking: ['cash', 100_000] }
		});
		await owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate: '2026-08-01' });
		await owner.mutation(api.transactions.functions.create, {
			accountId: accounts.Checking,
			date: '2026-08-10',
			amount: -2_500,
			payee: 'Corner Grocer',
			memo: ''
		});

		const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
			cutoverDate: '2026-08-20',
			today
		});

		assert(preview.kind === 'blocked', `expected a blocked preview, got ${preview.kind}`);
		expect(preview.mustResolve).toEqual([
			{
				kind: 'startingBalanceLater',
				accountId: accounts.Checking,
				accountName: 'Checking',
				date: '2026-09-01'
			}
		]);
		expect(preview.accounts).toMatchObject([
			{ name: 'Checking', startingBalance: null, proposedStartingBalance: null }
		]);
	});
	test('folds into a Starting Balance dated on the new date, which is not after it', async () => {
		const { owner, accounts, categories } = await startBudget({
			cutoverDate: '2026-09-01',
			accounts: { Checking: ['cash', 100_000] },
			groups: { Everyday: ['Groceries'] }
		});
		await owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate: '2026-08-01' });
		await owner.mutation(api.transactions.functions.create, {
			accountId: accounts.Checking,
			date: '2026-08-10',
			amount: -2_500,
			payee: 'Corner Grocer',
			categoryId: categories.Groceries,
			memo: ''
		});

		const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
			cutoverDate: '2026-09-01',
			today
		});

		assert(preview.kind === 'ready', `expected a ready preview, got ${preview.kind}`);
		expect(preview.accounts).toMatchObject([
			{
				name: 'Checking',
				startingBalance: { amount: 100_000, date: '2026-09-01' },
				transactions: [{ date: '2026-08-10', amount: -2_500 }],
				proposedStartingBalance: 97_500
			}
		]);
		expect(preview.budget.readyToAssign.after).toBe(97_500);
	});
});

describe('a later cutover date preview it cannot work out', () => {
	test.each([
		{
			cutoverDate: '2026-09-01',
			reason: 'notLater',
			error: { reason: 'out_of_range', meta: { after: '2026-09-01' } }
		},
		{
			cutoverDate: '2026-08-20',
			reason: 'notLater',
			error: { reason: 'out_of_range', meta: { after: '2026-09-01' } }
		},
		{
			cutoverDate: '2026-11-14',
			reason: 'notYet',
			error: { reason: 'date_in_future', meta: { max: today } }
		}
	] as const)('$cutoverDate is $reason', async ({ cutoverDate, reason, error }) => {
		const { owner } = await startBudget({
			cutoverDate: '2026-09-01',
			accounts: { Checking: ['cash', 100_000] }
		});

		const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
			cutoverDate,
			today
		});

		assert(preview.kind === 'unsupported', `expected an unsupported preview, got ${preview.kind}`);
		expect(preview.reason).toBe(reason);
		expect(preview.error).toMatchObject(error);
		expect(preview.message).not.toBe('');
	});

	test('says so when no cutover date is set yet', async () => {
		const { owner } = newBackend();

		expect(
			await owner.query(api.cutover.functions.previewLaterCutover, {
				cutoverDate: '2026-11-01',
				today
			})
		).toMatchObject({
			kind: 'unsupported',
			reason: 'noCutoverDate',
			error: { reason: 'required', field: 'cutoverDate' }
		});
	});

	test.each([
		{
			read: 'Transactions dated before the new date',
			limit: LATER_CUTOVER_READS.transactions,
			named: 'Transactions are dated before that day',
			crowd: async (ctx: MutationCtx, checking: Id<'accounts'>) => {
				for (let n = 0; n <= LATER_CUTOVER_READS.transactions; n++) {
					await ctx.db.insert('transactions', {
						accountId: checking,
						date: '2026-10-01',
						amount: -100,
						cleared: 'uncleared',
						approved: true
					});
				}
			}
		},
		{
			read: 'bank rows behind one earlier Transaction',
			limit: LATER_CUTOVER_READS.bankRows,
			named: 'bank rows',
			crowd: async (ctx: MutationCtx, checking: Id<'accounts'>) => {
				const transactionId = await ctx.db.insert('transactions', {
					accountId: checking,
					date: '2026-10-01',
					amount: -100,
					cleared: 'uncleared',
					approved: true
				});
				for (let n = 0; n <= LATER_CUTOVER_READS.bankRows; n++) {
					await ctx.db.insert('imports', {
						source: 'csv',
						accountId: checking,
						date: '2026-10-01',
						amount: -100,
						bankText: `SAMPLE ROW ${String(n)}`,
						transactionId,
						matched: false,
						state: 'linked'
					});
				}
			}
		},
		{
			read: 'amounts assigned in the months before the new date',
			limit: LATER_CUTOVER_READS.earlierAssignments,
			named: 'Assigned amounts are in the months before that date',
			crowd: async (ctx: MutationCtx, checking: Id<'accounts'>) => {
				await ctx.db.insert('transactions', {
					accountId: checking,
					date: '2026-10-01',
					amount: -100,
					cleared: 'uncleared',
					approved: true
				});
				const groupId = await ctx.db.insert('categoryGroups', {
					name: 'Everyday',
					position: 1,
					kind: 'normal'
				});
				for (let n = 0; n <= LATER_CUTOVER_READS.earlierAssignments; n++) {
					const categoryId = await ctx.db.insert('categories', {
						groupId,
						name: `Envelope ${String(n)}`,
						position: n,
						kind: 'normal'
					});
					await ctx.db.insert('assignments', { month: '2026-10', categoryId, amount: 100 });
				}
			}
		}
	])(
		'names its limit on $read rather than previewing part of it',
		async ({ limit, named, crowd }) => {
			const { t, owner, accounts } = await startBudget({
				cutoverDate: '2026-09-01',
				accounts: { Checking: ['cash', 100_000] }
			});
			await t.run((ctx) => crowd(ctx, accounts.Checking));

			const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
				cutoverDate: '2026-11-01',
				today
			});

			assert(
				preview.kind === 'unsupported',
				`expected an unsupported preview, got ${preview.kind}`
			);
			expect(preview.reason).toBe('tooMany');
			expect(preview.error).toMatchObject({ reason: 'limit_exceeded', meta: { limit } });
			expect(preview.message).toContain(`More than ${String(limit)} ${named}`);
		}
	);

	test.each(['2026-11-01', '2026-12-01'])(
		'with nothing dated before %s, says there is nothing to fold, even after today',
		async (cutoverDate) => {
			const { owner } = await startBudget({ cutoverDate: '2026-09-01' });

			expect(
				await owner.query(api.cutover.functions.previewLaterCutover, { cutoverDate, today })
			).toEqual({
				kind: 'nothingBefore',
				from: '2026-09-01',
				to: cutoverDate
			});
		}
	);
});

describe('a later cutover date preview that can proceed', () => {
	test('says when a bank Account now feeds another Account, as its earlier history stays in the old one', async () => {
		const { t, owner, accounts } = await startBudget({
			cutoverDate: '2026-09-01',
			accounts: { Checking: ['cash', 100_000], Savings: ['cash', 50_000] }
		});
		const imported = await owner.mutation(api.transactions.functions.create, {
			accountId: accounts.Checking,
			date: '2026-10-03',
			amount: -2_500,
			payee: 'Corner Grocer',
			memo: ''
		});
		await t.run(async (ctx) => {
			const connectionId = await ctx.db.insert('bankConnections', {
				name: 'Sample Bank (Sandbox)',
				status: 'ok',
				provider: { kind: 'sandbox' }
			});
			const connectionAccountId = await ctx.db.insert('connectionAccounts', {
				connectionId,
				externalId: 'account-synthetic-checking',
				state: 'mapped',
				accountId: accounts.Savings
			});
			await ctx.db.insert('imports', {
				source: 'plaid',
				sourceId: 'synthetic-grocer',
				accountId: accounts.Checking,
				connectionAccountId,
				date: '2026-10-03',
				amount: -2_500,
				bankText: 'SAMPLE CORNER GROCER',
				transactionId: imported,
				matched: false,
				state: 'linked'
			});
		});

		const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
			cutoverDate: '2026-11-01',
			today
		});

		assert(preview.kind === 'ready', `expected a ready preview, got ${preview.kind}`);
		expect(preview.cautions).toContainEqual({
			kind: 'remapped',
			accountName: 'Checking',
			count: 1,
			total: -2_500,
			nowAccountName: 'Savings'
		});
		expect(preview.accounts[0]).toMatchObject({
			name: 'Checking',
			transactions: [{ date: '2026-10-03', fromBank: true }],
			proposedStartingBalance: 97_500
		});
	});

	test.each([
		{
			change: 'an earlier Transaction’s amount',
			reviewed: 'changes',
			edit: async ({ owner, checking, entry }: FingerprintCase) => {
				await owner.mutation(api.transactions.functions.update, {
					transactionId: checking,
					...entry('Checking', '2026-10-03', -2_700)
				});
			}
		},
		{
			change: 'income after the new date, which Ready to Assign shows',
			reviewed: 'changes',
			edit: async ({ owner, entry, readyToAssignId }: FingerprintCase) => {
				await owner.mutation(api.transactions.functions.create, {
					...entry('Checking', '2026-11-03', 20_000),
					categoryId: readyToAssignId
				});
			}
		},
		{
			change: 'which Account holds each of two equal earlier Transactions',
			reviewed: 'changes',
			edit: async ({ owner, checking, savings, entry }: FingerprintCase) => {
				await owner.mutation(api.transactions.functions.update, {
					transactionId: checking,
					...entry('Savings', '2026-10-03', -2_500)
				});
				await owner.mutation(api.transactions.functions.update, {
					transactionId: savings,
					...entry('Checking', '2026-10-03', -2_500)
				});
			}
		},
		{
			change: 'only the order the Accounts are listed in',
			reviewed: 'stays',
			edit: async ({ owner, accounts }: FingerprintCase) => {
				await owner.mutation(api.accounts.functions.reorder, {
					accountIds: [accounts.Savings, accounts.Checking]
				});
			}
		}
	])('identifies what it shows: $change $reviewed the fingerprint', async ({ reviewed, edit }) => {
		const { owner, accounts, readyToAssignId } = await startBudget({
			cutoverDate: '2026-09-01',
			accounts: { Checking: ['cash', 100_000], Savings: ['cash', 50_000] }
		});
		const entry = (account: keyof typeof accounts, date: string, amount: number) => ({
			accountId: accounts[account],
			date,
			amount,
			payee: 'Corner Grocer',
			memo: ''
		});
		const checking = await owner.mutation(
			api.transactions.functions.create,
			entry('Checking', '2026-10-03', -2_500)
		);
		const savings = await owner.mutation(
			api.transactions.functions.create,
			entry('Savings', '2026-10-03', -2_500)
		);
		const fingerprint = async () => {
			const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
				cutoverDate: '2026-11-01',
				today
			});
			assert(preview.kind === 'ready', `expected a ready preview, got ${preview.kind}`);
			return preview.fingerprint;
		};
		const first = await fingerprint();
		expect(await fingerprint()).toBe(first);

		await edit({ owner, accounts, checking, savings, entry, readyToAssignId });

		if (reviewed === 'changes') expect(await fingerprint()).not.toBe(first);
		else expect(await fingerprint()).toBe(first);
	});
});

describe('applying a confirmed later cutover date', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-13T18:00:00Z'));
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	async function reviewedOn(owner: Owner, cutoverDate: string, on: string) {
		const preview = await owner.query(api.cutover.functions.previewLaterCutover, {
			cutoverDate,
			today: on
		});
		assert(preview.kind === 'ready', `expected a ready preview, got ${preview.kind}`);
		return preview;
	}

	const reviewed = (owner: Owner, cutoverDate: string) => reviewedOn(owner, cutoverDate, today);

	interface RefusalCase {
		owner: Owner;
		accounts: Readonly<Record<'Checking' | 'Card', Id<'accounts'>>>;
		fingerprint: string;
	}

	async function accountingState(t: Backend) {
		return await t.run(async (ctx) => {
			const transactions = await ctx.db.query('transactions').collect();
			return {
				cutoverDate: (await ctx.db.query('settings').first())?.cutoverDate,
				transactions: transactions
					.map((row) => ({
						accountId: row.accountId,
						date: row.date,
						amount: row.amount,
						cleared: row.cleared,
						approved: row.approved,
						kind: row.kind ?? null
					}))
					.toSorted((a, b) =>
						`${a.date}${String(a.amount)}`.localeCompare(`${b.date}${String(b.amount)}`)
					),
				splitLines: (await ctx.db.query('transactionSplits').collect()).length,
				bankRows: (await ctx.db.query('imports').collect()).map((row) => ({
					bankText: row.bankText,
					transactionId: row.transactionId ?? null,
					matched: row.matched
				})),
				assignments: (await ctx.db.query('assignments').collect()).map((row) => [
					row.month,
					row.categoryId,
					row.amount
				])
			};
		});
	}

	async function totalsKeptMatchRebuilt(t: Backend) {
		const totals = () =>
			t.run(async (ctx) =>
				(await ctx.db.query('monthlyTotals').collect())
					.map(({ month, accountId, bucket, amount, count }) => ({
						month,
						accountId,
						bucket,
						amount,
						count
					}))
					.toSorted((a, b) =>
						`${a.month}${a.accountId}${a.bucket}`.localeCompare(
							`${b.month}${b.accountId}${b.bucket}`
						)
					)
			);
		const kept = await totals();
		await t.mutation(internal.maintenance.migrations.rebuildMonthlyTotals, {});
		expect(kept).toEqual(await totals());
	}

	test('folds the earlier history into Starting Balances on the new date and leaves the budget the preview showed', async () => {
		const { t, owner, accounts, categories } = await septemberBudget();
		const { fingerprint } = await reviewed(owner, '2026-11-01');

		await owner.mutation(api.cutover.functions.applyLaterCutover, {
			cutoverDate: '2026-11-01',
			today,
			fingerprint,
			unlockReconciled: true
		});

		expect(await accountingState(t)).toEqual({
			cutoverDate: '2026-11-01',
			transactions: [
				{
					accountId: accounts.Card,
					date: '2026-11-01',
					amount: -19_000,
					cleared: 'cleared',
					approved: true,
					kind: 'startingBalance'
				},
				{
					accountId: accounts.Checking,
					date: '2026-11-01',
					amount: 65_500,
					cleared: 'cleared',
					approved: true,
					kind: 'startingBalance'
				},
				{
					accountId: accounts.Checking,
					date: '2026-11-05',
					amount: -3_000,
					cleared: 'uncleared',
					approved: true,
					kind: null
				}
			],
			splitLines: 0,
			bankRows: [{ bankText: 'SAMPLE COFFEE CART', transactionId: null, matched: false }],
			assignments: [['2026-11', categories.Groceries, 5_000]]
		});
		const balances = await owner.query(api.accounts.functions.list, {});
		expect(balances.map((account) => [account.name, account.balance])).toEqual([
			['Checking', 62_500],
			['Card', -19_000]
		]);
		const november = await owner.query(api.budget.functions.month, { month: '2026-11', today });
		expect(november.readyToAssign.amount).toBe(60_500);
		await totalsKeptMatchRebuilt(t);
	});

	test.each([
		{
			refusal: 'a preview that changed after the owner reviewed it',
			message: /changed since you reviewed it/,
			confirm: async ({ owner, accounts, fingerprint }: RefusalCase) => {
				await owner.mutation(api.transactions.functions.create, {
					accountId: accounts.Card,
					date: '2026-10-21',
					amount: -1_000,
					payee: 'Night Market',
					memo: ''
				});
				return { cutoverDate: '2026-11-01', today, fingerprint, unlockReconciled: true };
			}
		},
		{
			refusal: 'Reconciled history the owner did not unlock',
			message: /Reconciled/,
			confirm: ({ fingerprint }: RefusalCase) =>
				Promise.resolve({ cutoverDate: '2026-11-01', today, fingerprint, unlockReconciled: false })
		},
		{
			refusal: 'a device date that is not yet today anywhere on Earth',
			message: /device's date/,
			confirm: async ({ owner }: RefusalCase) => {
				const { fingerprint } = await reviewedOn(owner, '2026-11-01', '2026-11-15');
				return {
					cutoverDate: '2026-11-01',
					today: '2026-11-15',
					fingerprint,
					unlockReconciled: true
				};
			}
		}
	])('refuses $refusal and changes nothing', async ({ message, confirm }) => {
		const { t, owner, accounts } = await septemberBudget();
		const { fingerprint } = await reviewed(owner, '2026-11-01');
		const args = await confirm({ owner, accounts, fingerprint });
		const before = await persisted(t);

		expect(
			await publicErrorMessage(owner.mutation(api.cutover.functions.applyLaterCutover, args))
		).toMatch(message);

		expect(await persisted(t)).toEqual(before);
	});

	test.each([
		{ now: '2026-11-01T11:59:00Z', on: '2026-10-31', confirms: true },
		{ now: '2026-11-01T12:00:00Z', on: '2026-10-31', confirms: false },
		{ now: '2026-11-01T09:59:00Z', on: '2026-11-02', confirms: false },
		{ now: '2026-11-01T10:00:00Z', on: '2026-11-02', confirms: true }
	])(
		'at $now, takes a device date of $on as today somewhere on Earth: $confirms',
		async ({ now, on, confirms }) => {
			vi.setSystemTime(new Date(now));
			const { owner } = await startBudget({
				cutoverDate: '2026-09-01',
				accounts: { Checking: ['cash', 10_000] }
			});
			const { fingerprint } = await reviewedOn(owner, '2026-10-01', on);

			const refusal = await publicErrorMessage(
				owner.mutation(api.cutover.functions.applyLaterCutover, {
					cutoverDate: '2026-10-01',
					today: on,
					fingerprint,
					unlockReconciled: false
				})
			);

			expect(refusal).toEqual(confirms ? undefined : expect.stringMatching(/device's date/));
		}
	);

	test('confirming the same preview again, as a retry does, changes nothing more', async () => {
		const { t, owner } = await septemberBudget();
		const confirmed = {
			cutoverDate: '2026-11-01',
			today,
			fingerprint: (await reviewed(owner, '2026-11-01')).fingerprint,
			unlockReconciled: true
		};
		const moveId = await owner.mutation(api.cutover.functions.applyLaterCutover, confirmed);
		const applied = await persisted(t);

		expect(await owner.mutation(api.cutover.functions.applyLaterCutover, confirmed)).toBe(moveId);

		expect(await persisted(t)).toEqual(applied);
	});

	test('undoing the move puts back the history, Starting Balances and assignments it replaced, once', async () => {
		const { t, owner } = await septemberBudget();
		const before = await ledger(t);
		const moveId = await owner.mutation(api.cutover.functions.applyLaterCutover, {
			cutoverDate: '2026-11-01',
			today,
			fingerprint: (await reviewed(owner, '2026-11-01')).fingerprint,
			unlockReconciled: true
		});
		expect(await owner.query(api.cutover.functions.lastMove, {})).toMatchObject({
			moveId,
			from: '2026-09-01',
			to: '2026-11-01'
		});

		await owner.mutation(api.cutover.functions.undoLaterCutover, { moveId });
		const undone = await persisted(t);
		await owner.mutation(api.cutover.functions.undoLaterCutover, { moveId });

		expect(await persisted(t)).toEqual(undone);
		expect(await ledger(t)).toEqual(before);
		expect(await owner.query(api.cutover.functions.lastMove, {})).toBeNull();
		await totalsKeptMatchRebuilt(t);
	});

	interface StartingBalanceEdit {
		owner: Owner;
		accounts: Readonly<Record<'Checking' | 'Card', Id<'accounts'>>>;
		categories: Readonly<Record<'Groceries' | 'Dining', Id<'categories'>>>;
		startingBalance: Doc<'transactions'>;
	}

	async function movedToNovember() {
		const budget = await septemberBudget();
		const moveId = await budget.owner.mutation(api.cutover.functions.applyLaterCutover, {
			cutoverDate: '2026-11-01',
			today,
			fingerprint: (await reviewed(budget.owner, '2026-11-01')).fingerprint,
			unlockReconciled: true
		});
		const startingBalance = await budget.t.run((ctx) =>
			ctx.db
				.query('transactions')
				.withIndex('by_accountId_and_kind', (q) =>
					q.eq('accountId', budget.accounts.Checking).eq('kind', 'startingBalance')
				)
				.unique()
		);
		assert(startingBalance !== null);
		return { ...budget, moveId, startingBalance };
	}

	const editStartingBalance = (
		{ owner, accounts, startingBalance }: StartingBalanceEdit,
		change: { memo: string; categoryId: Id<'categories'> }
	) =>
		owner.mutation(api.transactions.functions.update, {
			transactionId: startingBalance._id,
			accountId: accounts.Checking,
			date: startingBalance.date,
			amount: startingBalance.amount,
			payee: '',
			...change
		});

	test.each([
		{
			change: 'its amount',
			message: /Checking's Starting Balance changed since the move \(its amount\)/,
			edit: ({ owner, accounts }: StartingBalanceEdit) =>
				owner.mutation(api.accounts.functions.setStartingBalance, {
					accountId: accounts.Checking,
					startingBalance: 65_000
				})
		},
		{
			change: 'its Category and memo',
			message: /Checking's Starting Balance changed since the move \(its Category and memo\)/,
			edit: (edit: StartingBalanceEdit) =>
				editStartingBalance(edit, { categoryId: edit.categories.Dining, memo: 'opening float' })
		},
		{
			change: 'its Cleared state',
			message: /Checking's Starting Balance changed since the move \(its Cleared state\)/,
			edit: ({ owner, startingBalance }: StartingBalanceEdit) =>
				owner.mutation(api.transactions.functions.setCleared, {
					transactionId: startingBalance._id,
					cleared: false
				})
		},
		{
			change: 'its approval',
			message: /Checking's Starting Balance changed since the move \(its approval\)/,
			edit: ({ owner, startingBalance }: StartingBalanceEdit) =>
				owner.mutation(api.transactions.functions.unapprove, {
					transactionIds: [startingBalance._id]
				})
		},
		{
			change: 'its deletion',
			message: /Checking's Starting Balance was deleted since the move/,
			edit: ({ owner, startingBalance }: StartingBalanceEdit) =>
				owner.mutation(api.transactions.functions.remove, { transactionId: startingBalance._id })
		}
	])(
		'will not undo the move over $change since, which Undo would overwrite, and changes nothing',
		async ({ message, edit }) => {
			const moved = await movedToNovember();
			await edit(moved);
			const edited = await persisted(moved.t);

			expect(
				await publicErrorMessage(
					moved.owner.mutation(api.cutover.functions.undoLaterCutover, { moveId: moved.moveId })
				)
			).toMatch(message);

			expect(await persisted(moved.t)).toEqual(edited);
		}
	);

	test('undoes the move past later edits it does not overwrite, and keeps them', async () => {
		const { t, owner, accounts, categories, moveId } = await movedToNovember();
		const later = await owner.mutation(api.transactions.functions.create, {
			accountId: accounts.Checking,
			date: '2026-11-04',
			amount: -321,
			payee: 'Hardware Store',
			memo: 'hinges',
			categoryId: categories.Dining
		});
		await owner.mutation(api.budget.functions.setAssigned, {
			month: '2026-11',
			categoryId: categories.Dining,
			amount: 2_000
		});

		await owner.mutation(api.cutover.functions.undoLaterCutover, { moveId });

		expect(await owner.query(api.cutover.functions.get, {})).toEqual({ cutoverDate: '2026-09-01' });
		expect(await t.run((ctx) => ctx.db.get('transactions', later))).toMatchObject({
			date: '2026-11-04',
			amount: -321,
			memo: 'hinges',
			categoryId: categories.Dining
		});
		const balances = await owner.query(api.accounts.functions.list, {});
		expect(balances.find((account) => account.name === 'Checking')?.balance).toBe(
			100_000 - 12_000 - 4_500 - 10_000 - 8_000 - 3_000 - 321
		);
		const november = await owner.query(api.budget.functions.month, { month: '2026-11', today });
		expect(
			november.groups
				.flatMap((group) => group.categories)
				.find((category) => category.id === categories.Dining)?.assigned
		).toBe(2_000);
		await totalsKeptMatchRebuilt(t);
	});

	test('will not undo an earlier move once the cutover date has moved again, even after undoing the later move', async () => {
		const { t, owner, moveId } = await movedToNovember();
		const second = await owner.mutation(api.cutover.functions.applyLaterCutover, {
			cutoverDate: '2026-11-02',
			today,
			fingerprint: (await reviewed(owner, '2026-11-02')).fingerprint,
			unlockReconciled: true
		});
		const movedAgain = await persisted(t);

		expect(
			await publicErrorMessage(owner.mutation(api.cutover.functions.undoLaterCutover, { moveId }))
		).toMatch(/moved again/);
		expect(await persisted(t)).toEqual(movedAgain);

		await owner.mutation(api.cutover.functions.undoLaterCutover, { moveId: second });
		const secondUndone = await persisted(t);
		expect(
			await publicErrorMessage(owner.mutation(api.cutover.functions.undoLaterCutover, { moveId }))
		).toMatch(/moved again/);
		expect(await persisted(t)).toEqual(secondUndone);
	});

	test('will not undo a move once the date was changed away and back without moving history', async () => {
		const { t, owner, moveId } = await movedToNovember();
		await owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate: '2026-10-31' });
		await owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate: '2026-11-01' });
		const changedBack = await persisted(t);

		expect(await owner.query(api.cutover.functions.lastMove, {})).toBeNull();
		expect(
			await publicErrorMessage(owner.mutation(api.cutover.functions.undoLaterCutover, { moveId }))
		).toMatch(/moved again/);
		expect(await persisted(t)).toEqual(changedBack);
	});

	test('still offers the undo after the date is saved again unchanged', async () => {
		const { owner, moveId } = await movedToNovember();
		await owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate: '2026-11-01' });

		expect(await owner.query(api.cutover.functions.lastMove, {})).toMatchObject({ moveId });
	});
});

async function ledger(t: Backend) {
	return await t.run(async (ctx) => {
		const transactions = await ctx.db.query('transactions').collect();
		const accountOf = new Map(transactions.map((row) => [row._id, row.accountId]));
		const bankRows = await ctx.db.query('imports').collect();
		const lines = await ctx.db.query('transactionSplits').collect();
		const byText = (a: string, b: string) => a.localeCompare(b);
		return {
			cutoverDate: (await ctx.db.query('settings').first())?.cutoverDate,
			transactions: transactions
				.map(({ _id, transferTransactionId, ...row }) =>
					JSON.stringify({
						...row,
						_creationTime: null,
						transferAccountId:
							transferTransactionId === undefined ? null : accountOf.get(transferTransactionId),
						lines: lines
							.filter((line) => line.transactionId === _id)
							.map((line) => [line.categoryId, line.amount, line.date, line.memo ?? null])
							.toSorted(),
						bankRows: bankRows
							.filter((row) => row.transactionId === _id)
							.map((row) => [row.bankText, row.matched, row.state])
					})
				)
				.toSorted(byText),
			detachedBankRows: bankRows.filter((row) => row.transactionId === undefined).length,
			assignments: (await ctx.db.query('assignments').collect())
				.map((row) => `${row.month} ${row.categoryId} ${String(row.amount)}`)
				.toSorted(byText),
			totals: (await ctx.db.query('monthlyTotals').collect())
				.map((row) =>
					[row.month, row.accountId, row.bucket, String(row.amount), String(row.count)].join(' ')
				)
				.toSorted(byText)
		};
	});
}
