import { Effect } from 'effect';
import { assert, describe, expect, test } from 'vitest';

import { decodeBankFile } from '../../src/lib/features/imports/domain/bankFiles';
import { addDays } from '../../src/lib/shared/domain/date';
import { UNAPPROVED_COUNT_LIMIT } from '../../src/lib/features/transactions/domain/unapproved';
import checkingCsv from '../../src/lib/features/imports/domain/fixtures/synthetic/capital-one-checking.csv?raw';
import checkingQfx from '../../src/lib/features/imports/domain/fixtures/synthetic/capital-one-checking.qfx?raw';
import { api, internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import { publicErrorCode, startBudget, useOwnerEnv } from '../test.helper';

useOwnerEnv();

const cutoverDate = '2026-08-01';

async function budgetWithChecking() {
	const backend = await startBudget({ cutoverDate, accounts: { Checking: ['cash', 100_000] } });
	const { owner } = backend;
	const { Checking: checking } = backend.accounts;
	const rows = async () =>
		(
			await owner.query(api.transactions.functions.list, {
				accountId: checking,
				paginationOpts: { numItems: 50, cursor: null }
			})
		).page.filter((row) => row.payeeName !== 'Starting Balance');
	const balance = async () =>
		(await owner.query(api.accounts.functions.list, {})).find((account) => account._id === checking)
			?.balance;
	return { ...backend, checking, rows, balance };
}

const decode = (text: string) => Effect.runSync(decodeBankFile(text, cutoverDate));

const coffee = { date: '2026-08-16', amount: -450, bankText: 'SAMPLE COFFEE 0042' };

describe('importing a bank file', () => {
	test('adds new rows Cleared and Unapproved, counted at once, Payee from Bank Text', async () => {
		const { owner, checking, rows, balance } = await budgetWithChecking();
		const { source, rows: bankRows } = decode(checkingQfx);

		expect(
			await owner.mutation(api.imports.functions.commit, {
				accountId: checking,
				source,
				rows: bankRows
			})
		).toEqual({ added: 2, matched: 0, skipped: 0 });

		expect(await balance()).toBe(100_000 - 4_250 + 231_042);
		expect(await rows()).toMatchObject([
			{
				date: '2026-08-15',
				amount: 231_042,
				payeeName: 'SAMPLE PAYROLL & CO',
				categoryId: null,
				cleared: true,
				approved: false,
				bankRows: [{ bankText: 'SAMPLE PAYROLL & CO', matched: false }]
			},
			{ date: '2026-08-14', amount: -4_250, cleared: true, approved: false }
		]);
		expect(await owner.query(api.transactions.functions.unapprovedCount, {})).toBe(2);
	});

	test('a row never Matches a Transaction whose eleventh Bank Row already came from the same kind of file', async () => {
		const { owner, t, checking, rows } = await budgetWithChecking();
		const handEntered = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date: coffee.date,
			amount: coffee.amount,
			payee: 'Sample Coffee',
			memo: ''
		});
		await t.run(async (ctx) => {
			const statementRow = {
				accountId: checking,
				date: coffee.date,
				amount: coffee.amount,
				bankText: 'SAMPLE STATEMENT ROW',
				transactionId: handEntered,
				matched: true,
				state: 'linked' as const
			};
			for (let index = 0; index < 10; index++) {
				await ctx.db.insert('imports', { ...statementRow, source: 'qfx' });
			}
			await ctx.db.insert('imports', { ...statementRow, source: 'csv' });
		});

		expect(
			await owner.mutation(api.imports.functions.commit, {
				accountId: checking,
				source: 'csv',
				rows: [{ ...coffee, date: addDays(coffee.date, 1) }]
			})
		).toEqual({ added: 1, matched: 0, skipped: 0 });
		expect((await rows()).filter((row) => row.amount === coffee.amount)).toHaveLength(2);
	});

	test('a CSV row on the day of a Transaction already imported from a CSV previews as its likely duplicate, skipped unless picked as new', async () => {
		const { owner, checking, rows } = await budgetWithChecking();
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source: 'csv',
			rows: [coffee]
		});
		const relabelled = { ...coffee, bankText: 'SAMPLE COFFEE' };
		const file = { accountId: checking, source: 'csv' as const, rows: [relabelled] };

		const [held] = await owner.query(api.imports.functions.preview, file);
		assert(held?.kind === 'skip');
		expect(held.alike).toMatchObject({ date: coffee.date, amount: coffee.amount });
		expect(await owner.mutation(api.imports.functions.commit, file)).toEqual({
			added: 0,
			matched: 0,
			skipped: 1
		});
		expect(
			await owner.mutation(api.imports.functions.commit, {
				...file,
				rows: [{ ...relabelled, pick: 'new' as const }]
			})
		).toEqual({ added: 1, matched: 0, skipped: 0 });
		expect((await rows()).filter((row) => row.amount === coffee.amount)).toHaveLength(2);
	});

	test('a row whose Bank Text is Starting Balance gets an ordinary Payee of that name, which renames like any other', async () => {
		const { owner, checking } = await budgetWithChecking();
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source: 'csv',
			rows: [{ ...coffee, bankText: 'Starting Balance' }]
		});
		const imported = async () =>
			(
				await owner.query(api.transactions.functions.list, {
					accountId: checking,
					paginationOpts: { numItems: 50, cursor: null }
				})
			).page.find((row) => row.amount === -450);
		expect(await imported()).toMatchObject({ payeeName: 'Starting Balance' });
		const payee = (await owner.query(api.payees.functions.list, {})).find(
			(candidate) => candidate.name === 'Starting Balance'
		);
		assert(payee !== undefined, 'expected the imported Payee');

		await owner.mutation(api.payees.functions.rename, {
			payeeId: payee._id,
			name: 'Sample Opening Deposit'
		});

		expect(await imported()).toMatchObject({ payeeName: 'Sample Opening Deposit' });
	});

	test('the same QFX file twice adds nothing the second time', async () => {
		const { owner, checking, rows } = await budgetWithChecking();
		const { source, rows: bankRows } = decode(checkingQfx);
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source,
			rows: bankRows
		});

		expect(
			await owner.query(api.imports.functions.preview, {
				accountId: checking,
				source,
				rows: bankRows
			})
		).toEqual([{ kind: 'skip' }, { kind: 'skip' }]);
		expect(
			await owner.mutation(api.imports.functions.commit, {
				accountId: checking,
				source,
				rows: bankRows
			})
		).toEqual({ added: 0, matched: 0, skipped: 2 });
		expect(await rows()).toHaveLength(2);
	});

	test('the same CSV file twice adds nothing, yet keeps both identical coffees', async () => {
		const { owner, checking, rows } = await budgetWithChecking();
		const { source, rows: bankRows } = decode(checkingCsv);
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source,
			rows: bankRows
		});
		expect(await rows()).toHaveLength(4);

		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source,
			rows: bankRows
		});
		expect(await rows()).toHaveLength(4);
	});

	test('a CSV row matching a hand-entered Transaction Matches it, keeping what I entered', async () => {
		const { owner, checking, rows, balance } = await budgetWithChecking();
		const { groups } = await owner.query(api.categories.functions.list, {});
		const groupId =
			groups[0]?._id ??
			(await owner.mutation(api.categories.functions.createGroup, { name: 'Everyday' }));
		const categoryId = await owner.mutation(api.categories.functions.create, {
			groupId,
			name: 'Coffee'
		});
		const entered = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date: '2026-08-14',
			amount: -450,
			payee: 'Sample Coffee Shop',
			categoryId,
			memo: 'Oat latte'
		});

		const preview = await owner.query(api.imports.functions.preview, {
			accountId: checking,
			source: 'csv',
			rows: [coffee]
		});
		expect(preview).toMatchObject([{ kind: 'match', transaction: { _id: entered } }]);
		expect(
			await owner.mutation(api.imports.functions.commit, {
				accountId: checking,
				source: 'csv',
				rows: [coffee]
			})
		).toEqual({ added: 0, matched: 1, skipped: 0 });

		expect(await balance()).toBe(100_000 - 450);
		expect(await rows()).toMatchObject([
			{
				_id: entered,
				date: '2026-08-14',
				payeeName: 'Sample Coffee Shop',
				categoryId,
				memo: 'Oat latte',
				cleared: true,
				approved: false,
				bankRows: [{ bankText: 'SAMPLE COFFEE 0042', matched: true }]
			}
		]);
	});

	test('rejecting a unique Match keeps both Transactions and reviews only saved rows', async () => {
		const { owner, checking, rows } = await budgetWithChecking();
		const entered = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date: '2026-08-14',
			amount: coffee.amount,
			payee: 'Sample Diner',
			memo: 'Lunch'
		});
		const previous = { ...coffee, amount: -375, bankText: 'SAMPLE PREVIOUS' };
		const file = { accountId: checking, source: 'csv' as const };
		await owner.mutation(api.imports.functions.commit, { ...file, rows: [previous] });
		expect(
			await owner.query(api.imports.functions.preview, { ...file, rows: [coffee] })
		).toMatchObject([{ kind: 'match', transaction: { _id: entered } }]);
		const inputs = [
			{ ...coffee, pick: 'new' as const },
			previous,
			{ ...coffee, bankText: 'SAMPLE DINER' }
		];
		expect(
			await owner.query(api.imports.functions.preview, { ...file, rows: inputs })
		).toMatchObject([
			{ kind: 'new', candidates: [{ _id: entered }] },
			{ kind: 'skip' },
			{ kind: 'match', transaction: { _id: entered } }
		]);
		const result = await owner.mutation(api.imports.functions.commit, {
			...file,
			rows: inputs,
			includeReview: true
		});
		const saved = await rows();
		const added = saved.find((row) => row.bankRows[0]?.bankText === coffee.bankText);
		assert(added && added._id !== entered);
		expect(result).toMatchObject({
			added: 1,
			skipped: 1,
			matched: 1,
			review: [
				{ _id: added._id, date: coffee.date, amount: coffee.amount, payeeName: coffee.bankText },
				{
					_id: entered,
					date: '2026-08-14',
					amount: coffee.amount,
					payeeName: 'Sample Diner',
					memo: 'Lunch'
				}
			]
		});
		expect(saved.filter((row) => !row.approved)).toHaveLength(3);
	});

	test('a row that would Match the starting balance shows it under the Starting Balance label', async () => {
		const { owner, checking } = await budgetWithChecking();
		const listed = await owner.query(api.transactions.functions.list, {
			accountId: checking,
			paginationOpts: { numItems: 50, cursor: null }
		});
		const opening = listed.page.find((row) => row.startingBalance);
		assert(opening !== undefined, 'expected the starting balance');
		await owner.mutation(api.transactions.functions.setCleared, {
			transactionId: opening._id,
			cleared: false
		});

		expect(
			await owner.query(api.imports.functions.preview, {
				accountId: checking,
				source: 'csv',
				rows: [{ date: cutoverDate, amount: 100_000, bankText: 'OPENING DEPOSIT' }]
			})
		).toMatchObject([
			{ kind: 'match', transaction: { _id: opening._id, payeeName: 'Starting Balance' } }
		]);
	});

	test('two identical coffees stay two, one Matching the hand-entered one', async () => {
		const { owner, checking, rows } = await budgetWithChecking();
		await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date: '2026-08-16',
			amount: -450,
			payee: 'Sample Coffee Shop',
			memo: ''
		});

		expect(
			await owner.mutation(api.imports.functions.commit, {
				accountId: checking,
				source: 'csv',
				rows: [coffee, coffee]
			})
		).toEqual({ added: 1, matched: 1, skipped: 0 });
		expect((await rows()).map((row) => row.amount)).toEqual([-450, -450]);
	});

	test('a row with two candidates must be picked before saving', async () => {
		const { owner, checking, rows } = await budgetWithChecking();
		const enter = (date: string) =>
			owner.mutation(api.transactions.functions.create, {
				accountId: checking,
				date,
				amount: -450,
				payee: 'Sample Coffee Shop',
				memo: ''
			});
		const near = await enter('2026-08-15');
		const far = await enter('2026-08-10');

		expect(
			await owner.query(api.imports.functions.preview, {
				accountId: checking,
				source: 'csv',
				rows: [coffee]
			})
		).toMatchObject([{ kind: 'ask', candidates: [{ _id: near }, { _id: far }] }]);
		expect(
			await publicErrorCode(
				owner.mutation(api.imports.functions.commit, {
					accountId: checking,
					source: 'csv',
					rows: [coffee]
				})
			)
		).toBe('INVALID_INPUT');

		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source: 'csv',
			rows: [{ ...coffee, pick: far }]
		});
		const byId = new Map((await rows()).map((row) => [row._id, row]));
		expect(byId.get(far)).toMatchObject({ cleared: true, approved: false });
		expect(byId.get(near)).toMatchObject({ cleared: false, approved: true });
	});

	test('the preview applies picks in order, as saving does, and keeps the picked rows options', async () => {
		const { owner, checking } = await budgetWithChecking();
		const enter = (date: string) =>
			owner.mutation(api.transactions.functions.create, {
				accountId: checking,
				date,
				amount: -450,
				payee: 'Sample Coffee Shop',
				memo: ''
			});
		const near = await enter('2026-08-16');
		const far = await enter('2026-08-07');
		const later = { date: '2026-08-22', amount: -450, bankText: 'SAMPLE COFFEE 0099' };
		const preview = (pick?: Id<'transactions'>) =>
			owner.query(api.imports.functions.preview, {
				accountId: checking,
				source: 'csv',
				rows: [pick === undefined ? coffee : { ...coffee, pick }, later]
			});

		expect(await preview()).toMatchObject([
			{ kind: 'ask', candidates: [{ _id: near }, { _id: far }] },
			{ kind: 'match', transaction: { _id: near } }
		]);
		const picked = await preview(near);
		expect(picked).toMatchObject([
			{ kind: 'match', transaction: { _id: near }, candidates: [{ _id: near }, { _id: far }] },
			{ kind: 'new' }
		]);
		expect(picked[1]).toEqual({ kind: 'new' });
	});

	test('a row with more candidates than the picker lists still asks, offering the ten nearest, earlier first on a tie, plus any pick beyond them', async () => {
		const { owner, checking } = await budgetWithChecking();
		const entered = new Map<number, Id<'transactions'>>();
		for (const offset of [6, -5, 5, 0, -4, 4, -3, 3, -2, 2, -1, 1]) {
			entered.set(
				offset,
				await owner.mutation(api.transactions.functions.create, {
					accountId: checking,
					date: addDays(coffee.date, offset),
					amount: -450,
					payee: `Sample Coffee Shop ${String(offset)}`,
					memo: ''
				})
			);
		}

		const [row] = await owner.query(api.imports.functions.preview, {
			accountId: checking,
			source: 'csv',
			rows: [coffee]
		});

		assert(row?.kind === 'ask');
		expect(row.candidates.map((candidate) => candidate._id)).toEqual(
			[0, -1, 1, -2, 2, -3, 3, -4, 4, -5].map((offset) => entered.get(offset))
		);

		const unlisted = entered.get(5);
		assert(unlisted !== undefined);
		const [picked] = await owner.query(api.imports.functions.preview, {
			accountId: checking,
			source: 'csv',
			rows: [{ ...coffee, pick: unlisted }]
		});
		assert(picked?.kind === 'match');
		expect(picked.transaction._id).toBe(unlisted);
		expect(picked.candidates?.map((candidate) => candidate._id)).toEqual(
			[0, -1, 1, -2, 2, -3, 3, -4, 4, 5].map((offset) => entered.get(offset))
		);
	});

	test('Unmatch splits the Bank Row back into its own Transaction, restoring both', async () => {
		const { owner, checking, rows, balance } = await budgetWithChecking();
		const entered = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date: '2026-08-14',
			amount: -450,
			payee: 'Sample Coffee Shop',
			memo: 'Oat latte'
		});
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source: 'csv',
			rows: [coffee]
		});
		const bankRowId = (await rows())[0]?.bankRows[0]?._id as Id<'imports'>;

		await owner.mutation(api.imports.functions.unmatch, { importId: bankRowId });

		expect(await balance()).toBe(100_000 - 900);
		const after = await rows();
		expect(after).toHaveLength(2);
		expect(after.find((row) => row._id === entered)).toMatchObject({
			payeeName: 'Sample Coffee Shop',
			memo: 'Oat latte',
			cleared: false,
			approved: true,
			bankRows: []
		});
		expect(after.find((row) => row._id !== entered)).toMatchObject({
			date: '2026-08-16',
			amount: -450,
			payeeName: 'SAMPLE COFFEE 0042',
			cleared: true,
			approved: false,
			bankRows: [{ _id: bankRowId, matched: false }]
		});
	});

	test('a file of 250 rows previews, and one row more is refused', async () => {
		const { owner, checking } = await budgetWithChecking();
		const rows = Array.from({ length: 251 }, (_, index) => ({
			...coffee,
			bankText: `SAMPLE SHOP ${String(index)}`
		}));
		const preview = (count: number) =>
			owner.query(api.imports.functions.preview, {
				accountId: checking,
				source: 'csv',
				rows: rows.slice(0, count)
			});

		expect(await preview(250)).toHaveLength(250);
		expect(await publicErrorCode(preview(251))).toBe('INVALID_INPUT');
	});

	test('a deleted imported Transaction does not come back with the same file', async () => {
		const { owner, checking, rows } = await budgetWithChecking();
		const { source, rows: bankRows } = decode(checkingQfx);
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source,
			rows: bankRows
		});
		const [first] = await rows();
		await owner.mutation(api.transactions.functions.remove, {
			transactionId: first?._id as Id<'transactions'>
		});

		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source,
			rows: bankRows
		});
		expect(await rows()).toHaveLength(1);
	});

	test.each([
		['a date before the cutover', { ...coffee, date: '2026-07-31' }, 'csv'],
		['an amount with fractions of a cent', { ...coffee, amount: -4.5 }, 'csv'],
		['blank Bank Text', { ...coffee, bankText: '  ' }, 'csv'],
		['a QFX row without an import ID', coffee, 'qfx'],
		['a CSV row with an import ID', { ...coffee, sourceId: 'X' }, 'csv']
	] as const)('refuses %s', async (_, row, source) => {
		const { owner, checking, rows } = await budgetWithChecking();

		expect(
			await publicErrorCode(
				owner.mutation(api.imports.functions.commit, { accountId: checking, source, rows: [row] })
			)
		).toBe('INVALID_INPUT');
		expect(await rows()).toHaveLength(0);
	});
});

describe('approving', () => {
	test('Unapproved narrows with a date range or Uncategorized, and approved rows leave it', async () => {
		const { owner, checking } = await budgetWithChecking();
		await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date: '2026-08-30',
			amount: -1_000,
			payee: 'Sample Market',
			memo: ''
		});
		const { source, rows: bankRows } = decode(checkingCsv);
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source,
			rows: bankRows
		});
		const dates = async (filters: { from?: string; uncategorized?: true }) =>
			(
				await owner.query(api.transactions.functions.list, {
					approval: 'unapproved',
					...filters,
					paginationOpts: { numItems: 50, cursor: null }
				})
			).page.map((row) => row.date);

		expect(await dates({ from: '2026-08-15' })).toEqual(['2026-08-16', '2026-08-16', '2026-08-15']);
		expect(await dates({ uncategorized: true })).toEqual([
			'2026-08-16',
			'2026-08-16',
			'2026-08-15',
			'2026-08-14'
		]);
		await owner.mutation(api.transactions.functions.approveAll, { accountId: checking });
		expect(await dates({ uncategorized: true })).toEqual([]);
	});

	test('editing approves, Approve all approves the rest, Undo restores only those and Approve shown approves only the chosen; Unapproved list first', async () => {
		const { owner, checking } = await budgetWithChecking();
		await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date: '2026-08-30',
			amount: -1_000,
			payee: 'Sample Market',
			memo: ''
		});
		const { source, rows: bankRows } = decode(checkingCsv);
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source,
			rows: bankRows
		});
		const list = async (approval: 'unapproved' | 'approved') =>
			(
				await owner.query(api.transactions.functions.list, {
					accountId: checking,
					approval,
					paginationOpts: { numItems: 50, cursor: null }
				})
			).page;

		const unapproved = await list('unapproved');
		expect(unapproved.map((row) => row.date)).toEqual([
			'2026-08-16',
			'2026-08-16',
			'2026-08-15',
			'2026-08-14'
		]);
		expect((await list('approved')).map((row) => row.payeeName)).toEqual([
			'Sample Market',
			'Starting Balance'
		]);

		const [first, second] = unapproved;
		assert(first !== undefined && second !== undefined, 'expected rows');
		await owner.mutation(api.transactions.functions.update, {
			transactionId: first._id,
			accountId: checking,
			date: first.date,
			amount: first.amount,
			payee: 'Sample Coffee Shop',
			memo: ''
		});
		await owner.mutation(api.transactions.functions.approve, { transactionId: second._id });
		expect(await owner.query(api.transactions.functions.unapprovedCount, {})).toBe(2);

		const approvedAll = await owner.mutation(api.transactions.functions.approveAll, {
			accountId: checking
		});
		expect(approvedAll).toHaveLength(2);
		expect(await owner.query(api.transactions.functions.unapprovedCount, {})).toBe(0);
		expect(await list('unapproved')).toEqual([]);

		expect(
			await owner.mutation(api.transactions.functions.unapprove, { transactionIds: approvedAll })
		).toBe(2);
		expect((await list('unapproved')).map((row) => row._id)).toEqual(
			unapproved.slice(2).map((row) => row._id)
		);

		const [, , third, fourth] = unapproved;
		assert(third !== undefined && fourth !== undefined, 'expected rows');
		expect(
			await owner.mutation(api.transactions.functions.approveMany, {
				transactionIds: [third._id, third._id, first._id]
			})
		).toEqual([third._id]);
		expect((await list('unapproved')).map((row) => row._id)).toEqual([fourth._id]);
		await expect(
			owner.mutation(api.transactions.functions.approveMany, {
				transactionIds: Array.from({ length: UNAPPROVED_COUNT_LIMIT + 1 }, () => fourth._id)
			})
		).rejects.toThrow('Too many Transactions');
	});

	test('Approve shown passes over a Transaction from before approvals, so its Undo cannot unapprove it', async () => {
		const { t, owner, checking } = await budgetWithChecking();
		const legacy = await t.run((ctx) =>
			ctx.db.insert('transactions', {
				accountId: checking,
				date: '2026-08-16',
				amount: -100,
				cleared: 'cleared'
			})
		);

		expect(
			await owner.mutation(api.transactions.functions.approveMany, { transactionIds: [legacy] })
		).toEqual([]);
	});

	test('counts Unapproved Transactions to one past the limit, so the count reads as at least', async () => {
		const { t, owner, checking } = await budgetWithChecking();
		await t.run(async (ctx) => {
			for (let index = 0; index <= UNAPPROVED_COUNT_LIMIT + 5; index++) {
				await ctx.db.insert('transactions', {
					accountId: checking,
					date: '2026-08-16',
					amount: -100,
					cleared: 'cleared',
					approved: false
				});
			}
		});

		expect(await owner.query(api.transactions.functions.unapprovedCount, {})).toBe(
			UNAPPROVED_COUNT_LIMIT + 1
		);
	});
});

describe('the budget month after a Bank Row write', () => {
	async function budgetWithGroceries() {
		const backend = await startBudget({
			cutoverDate,
			accounts: { Checking: ['cash', 100_000] },
			groups: { Everyday: ['Groceries'] }
		});
		const { owner, t } = backend;
		const { Checking: checking } = backend.accounts;
		const { Groceries: groceries } = backend.categories;
		const enter = (payee: string, date: string, amount: number) =>
			owner.mutation(api.transactions.functions.create, {
				accountId: checking,
				date,
				amount,
				payee,
				categoryId: groceries,
				memo: '',
				rememberCategory: true
			});
		const august = () =>
			owner.query(api.budget.functions.month, { month: '2026-08', today: '2026-08-20' });
		const augustKeptAndRebuilt = async () => {
			const kept = await august();
			await t.mutation(internal.maintenance.migrations.rebuildMonthlyTotals, {});
			return { kept, rebuilt: await august() };
		};
		const groceriesActivity = (month: Awaited<ReturnType<typeof august>>) =>
			month.groups.flatMap((group) => group.categories).find((c) => c.id === groceries)?.activity;
		return { ...backend, checking, enter, augustKeptAndRebuilt, groceriesActivity };
	}

	test("a file import counts a new row in its Payee's Category and a Match once, as a rebuild would", async () => {
		const b = await budgetWithGroceries();
		await b.enter('SAMPLE BOOKSHOP 0193', '2026-08-02', -999);
		await b.enter('Morning Latte', coffee.date, coffee.amount);

		await b.owner.mutation(api.imports.functions.commit, {
			accountId: b.checking,
			source: 'csv',
			rows: [coffee, { date: '2026-08-12', amount: -1_240, bankText: 'SAMPLE BOOKSHOP 0193' }]
		});

		const { kept, rebuilt } = await b.augustKeptAndRebuilt();
		expect(rebuilt).toEqual(kept);
		expect(b.groceriesActivity(kept)).toBe(-999 - 450 - 1_240);
		expect(kept.readyToAssign.uncategorized).toBe(0);
	});

	test('Unmatch counts the new Transaction without moving the one it leaves, as a rebuild would', async () => {
		const b = await budgetWithGroceries();
		const entered = await b.enter('Morning Latte', coffee.date, coffee.amount);
		await b.owner.mutation(api.imports.functions.commit, {
			accountId: b.checking,
			source: 'csv',
			rows: [coffee]
		});
		const matched = (
			await b.owner.query(api.transactions.functions.list, {
				accountId: b.checking,
				paginationOpts: { numItems: 10, cursor: null }
			})
		).page.find((row) => row._id === entered);
		const bankRowId = matched?.bankRows[0]?._id;
		assert(bankRowId !== undefined, 'expected the Match');

		await b.owner.mutation(api.imports.functions.unmatch, { importId: bankRowId });

		const { kept, rebuilt } = await b.augustKeptAndRebuilt();
		expect(rebuilt).toEqual(kept);
		expect(b.groceriesActivity(kept)).toBe(-450);
		expect(kept.readyToAssign.uncategorized).toBe(-450);
	});
});
