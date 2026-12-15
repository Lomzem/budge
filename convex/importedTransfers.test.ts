import { assert, describe, expect, test } from 'vitest';

import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { publicErrorCode, startBudget, useOwnerEnv } from './test.helper';

useOwnerEnv();

async function budgetWithTwoCashAccounts() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 100_000], Savings: ['cash', 500_000] }
	});
	const { owner } = backend;
	const { Checking: checking, Savings: savings } = backend.accounts;
	const rows = async (accountId: Id<'accounts'>) =>
		(
			await owner.query(api.transactions.list, {
				accountId,
				paginationOpts: { numItems: 50, cursor: null }
			})
		).page.filter((row) => row.payeeName !== 'Starting Balance');
	const importCsv = (
		accountId: Id<'accounts'>,
		row: { date: string; amount: number; bankText: string }
	) => owner.mutation(api.imports.commit, { accountId, source: 'csv', rows: [row] });
	const balances = async () =>
		Object.fromEntries(
			(await owner.query(api.accounts.list, {})).map((row) => [row.name, row.balance])
		);
	return { ...backend, checking, savings, rows, importCsv, balances };
}

const outOfChecking = { date: '2026-08-20', amount: -25_000, bankText: 'SAMPLE XFER TO SAV 0001' };
const intoSavings = { date: '2026-08-22', amount: 25_000, bankText: 'SAMPLE XFER FROM CHK 0001' };

const asTransfer = (
	row: { _id: Id<'transactions'>; accountId: Id<'accounts'>; date: string; amount: number },
	transferAccountId: Id<'accounts'>
) => ({
	transactionId: row._id,
	accountId: row.accountId,
	date: row.date,
	amount: row.amount,
	payee: '',
	memo: '',
	transferAccountId
});

describe('a Transfer from an imported Transaction', () => {
	test("creates the other side uncleared, which that Account's import Matches", async () => {
		const { owner, checking, savings, rows, importCsv, balances } =
			await budgetWithTwoCashAccounts();
		await importCsv(checking, outOfChecking);
		const [imported] = await rows(checking);
		assert(imported !== undefined, 'The import added nothing.');

		await owner.mutation(api.transactions.update, asTransfer(imported, savings));

		expect(await rows(savings)).toMatchObject([
			{ date: '2026-08-20', amount: 25_000, cleared: false, transfer: { accountId: checking } }
		]);

		expect(await importCsv(savings, intoSavings)).toEqual({ added: 0, matched: 1, skipped: 0 });

		expect(await rows(checking)).toMatchObject([
			{ amount: -25_000, cleared: true, transfer: { accountId: savings } }
		]);
		expect(await rows(savings)).toMatchObject([
			{
				date: '2026-08-20',
				amount: 25_000,
				cleared: true,
				transfer: { accountId: checking },
				bankRows: [{ bankText: 'SAMPLE XFER FROM CHK 0001', matched: true }]
			}
		]);
		expect(await balances()).toMatchObject({ Checking: 75_000, Savings: 525_000 });
	});
});

describe('when both sides are already imported', () => {
	async function bothImported() {
		const backend = await budgetWithTwoCashAccounts();
		await backend.importCsv(backend.checking, outOfChecking);
		await backend.importCsv(backend.savings, intoSavings);
		const [fromChecking] = await backend.rows(backend.checking);
		const [toSavings] = await backend.rows(backend.savings);
		assert(fromChecking !== undefined && toSavings !== undefined, 'The imports added nothing.');
		return { ...backend, fromChecking, toSavings };
	}

	test('Budge offers the other import, with the opposite amount, within 10 days', async () => {
		const { owner, checking, savings, importCsv, fromChecking, toSavings } = await bothImported();
		const notOfferedSameAmount = { ...intoSavings, amount: -25_000, bankText: 'SAMPLE FEE' };
		const notOfferedWrongDate = { ...intoSavings, date: '2026-09-05', bankText: 'SAMPLE LATE' };
		const notOfferedAlreadyATransferSide = {
			accountId: checking,
			transferAccountId: savings,
			date: '2026-08-21',
			amount: -25_000,
			payee: '',
			memo: ''
		};
		await importCsv(savings, notOfferedSameAmount);
		await importCsv(savings, notOfferedWrongDate);
		await owner.mutation(api.transactions.create, notOfferedAlreadyATransferSide);

		expect(
			await owner.query(api.transactions.transferCandidates, {
				transferAccountId: savings,
				date: fromChecking.date,
				amount: fromChecking.amount
			})
		).toEqual([
			{
				_id: toSavings._id,
				date: '2026-08-22',
				amount: 25_000,
				payeeName: 'SAMPLE XFER FROM CHK 0001',
				memo: null
			}
		]);
	});

	test('linking it makes one pair without a third Transaction', async () => {
		const { owner, checking, savings, rows, balances, fromChecking, toSavings } =
			await bothImported();

		await owner.mutation(api.transactions.update, {
			...asTransfer(fromChecking, savings),
			transferTransactionId: toSavings._id
		});

		expect(await rows(checking)).toMatchObject([
			{ _id: fromChecking._id, cleared: true, approved: true, transfer: { accountId: savings } }
		]);
		expect(await rows(savings)).toMatchObject([
			{
				_id: toSavings._id,
				date: '2026-08-20',
				amount: 25_000,
				payeeName: null,
				categoryId: null,
				cleared: true,
				approved: true,
				transfer: { accountId: checking },
				bankRows: [{ bankText: 'SAMPLE XFER FROM CHK 0001', matched: false }]
			}
		]);
		expect(await balances()).toMatchObject({ Checking: 75_000, Savings: 525_000 });
	});

	test('linking an import in place of a created side requires consent and invalidates the old confirmation', async () => {
		const { owner, checking, savings, rows, fromChecking, toSavings } = await bothImported();
		await owner.mutation(api.transactions.update, asTransfer(fromChecking, savings));
		expect(await rows(savings)).toHaveLength(2);
		const created = (await rows(savings)).find((side) => side._id !== toSavings._id);
		assert(created);
		const change = {
			transactionId: fromChecking._id,
			choice: { kind: 'uncategorized' } as const,
			replaceTransfer: {
				transactionId: created._id,
				accountId: savings,
				amount: 25_000,
				editedAccountId: checking,
				date: fromChecking.date,
				memo: ''
			}
		};

		const link = {
			...asTransfer(fromChecking, savings),
			transferTransactionId: toSavings._id
		};
		const state = () => Promise.all([rows(checking), rows(savings)]);
		const beforeLinking = await state();
		expect(await publicErrorCode(owner.mutation(api.transactions.update, link))).toBe(
			'INVALID_INPUT'
		);
		expect(await state()).toEqual(beforeLinking);
		await owner.mutation(api.transactions.update, {
			...link,
			expectedTransfer: { ...change.replaceTransfer, intent: 'replace' }
		});

		expect(await rows(savings)).toMatchObject([
			{ _id: toSavings._id, transfer: { accountId: fromChecking.accountId } }
		]);
		const before = await state();
		expect(await publicErrorCode(owner.mutation(api.transactions.categorize, change))).toBe(
			'INVALID_INPUT'
		);
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.update, {
					transactionId: fromChecking._id,
					accountId: checking,
					date: fromChecking.date,
					payee: '',
					amount: fromChecking.amount,
					memo: '',
					expectedTransfer: { ...change.replaceTransfer, intent: 'replace' }
				})
			)
		).toBe('INVALID_INPUT');
		expect(await state()).toEqual(before);
	});

	test.each([
		['entered by hand', { amount: 25_000, imported: false }],
		['with the same amount', { amount: -25_000, imported: true }]
	])('refuses to link one %s', async (_, { amount, imported }) => {
		const { owner, savings, rows, importCsv, fromChecking } = await bothImported();
		if (imported) await importCsv(savings, { ...intoSavings, amount, bankText: 'SAMPLE FEE' });
		else {
			await owner.mutation(api.transactions.create, {
				accountId: savings,
				date: '2026-08-21',
				amount,
				payee: 'Sample Payee',
				memo: ''
			});
		}
		const other = (await rows(savings)).find(
			(row) => row.date === (imported ? '2026-08-22' : '2026-08-21') && row.amount === amount
		);
		assert(other !== undefined, 'The other Transaction is missing.');

		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.update, {
					...asTransfer(fromChecking, savings),
					transferTransactionId: other._id
				})
			)
		).toBe('INVALID_INPUT');
	});
});

test.each(['create-then-import', 'link-existing'] as const)(
	'a Cash-to-Cash Transfer by %s leaves the budget as it was before either import',
	async (path) => {
		const { owner, checking, savings, rows, importCsv } = await budgetWithTwoCashAccounts();
		const budget = () => owner.query(api.budget.month, { month: '2026-08', today: '2026-08-31' });
		const before = await budget();

		await importCsv(checking, outOfChecking);
		if (path === 'link-existing') await importCsv(savings, intoSavings);
		const [fromChecking] = await rows(checking);
		const [toSavings] = await rows(savings);
		assert(fromChecking !== undefined, 'The import added nothing.');
		await owner.mutation(api.transactions.update, {
			...asTransfer(fromChecking, savings),
			...(path === 'link-existing' && toSavings ? { transferTransactionId: toSavings._id } : {})
		});
		if (path === 'create-then-import') await importCsv(savings, intoSavings);

		expect(await rows(savings)).toHaveLength(1);
		expect(await budget()).toEqual(before);
	}
);

test.each(['create-then-import', 'link-existing'] as const)(
	'a card payment by %s gives the budget what a card payment entered by hand gives it',
	async (path) => {
		const budgetWithCard = async () => {
			const backend = await budgetWithTwoCashAccounts();
			const card = await backend.owner.mutation(api.accounts.create, {
				name: 'Discover',
				kind: 'creditCard',
				startingBalance: -40_000
			});
			const budget = () =>
				backend.owner.query(api.budget.month, { month: '2026-08', today: '2026-08-31' });
			return { ...backend, card, budget };
		};
		const byHand = await budgetWithCard();
		await byHand.owner.mutation(api.transactions.create, {
			accountId: byHand.checking,
			transferAccountId: byHand.card,
			date: outOfChecking.date,
			amount: outOfChecking.amount,
			payee: '',
			memo: ''
		});

		const { owner, checking, card, rows, importCsv, balances, budget } = await budgetWithCard();
		const intoCard = { ...intoSavings, bankText: 'SAMPLE PAYMENT THANK YOU' };
		await importCsv(checking, outOfChecking);
		if (path === 'link-existing') await importCsv(card, intoCard);
		const [fromChecking] = await rows(checking);
		const [toCard] = await rows(card);
		assert(fromChecking !== undefined, 'The import added nothing.');
		await owner.mutation(api.transactions.update, {
			...asTransfer(fromChecking, card),
			...(path === 'link-existing' && toCard ? { transferTransactionId: toCard._id } : {})
		});
		if (path === 'create-then-import') await importCsv(card, intoCard);

		expect(await rows(card)).toMatchObject([
			{ amount: 25_000, cleared: true, transfer: { accountId: checking } }
		]);
		expect(await balances()).toEqual(await byHand.balances());
		expect(await budget()).toEqual(await byHand.budget());
	}
);

test('linking requires the owner to remove the imported split first and leaves no orphan lines', async () => {
	const { owner, t, checking, savings, rows, importCsv } = await budgetWithTwoCashAccounts();
	const everyday = await owner.mutation(api.categories.createGroup, { name: 'Everyday' });
	const category = (name: string) =>
		owner.mutation(api.categories.create, { groupId: everyday, name });
	const [groceries, household] = [await category('Groceries'), await category('Household')];
	await importCsv(checking, outOfChecking);
	await importCsv(savings, intoSavings);
	const [fromChecking] = await rows(checking);
	const [toSavings] = await rows(savings);
	assert(fromChecking !== undefined && toSavings !== undefined, 'No import');
	const edit = {
		transactionId: toSavings._id,
		accountId: savings,
		date: toSavings.date,
		amount: toSavings.amount,
		payee: 'Sample Payee',
		memo: ''
	};
	const splits = [
		{ categoryId: groceries, amount: 20_000, memo: 'Food' },
		{ categoryId: household, amount: 5_000, memo: 'Supplies' }
	];
	await owner.mutation(api.transactions.update, { ...edit, splits });
	const link = () =>
		owner.mutation(api.transactions.update, {
			...asTransfer(fromChecking, savings),
			transferTransactionId: toSavings._id
		});
	expect(await publicErrorCode(link())).toBe('INVALID_INPUT');
	expect(await rows(savings)).toMatchObject([{ _id: toSavings._id, splits, transfer: null }]);
	expect(await rows(checking)).toMatchObject([{ _id: fromChecking._id, transfer: null }]);

	await owner.mutation(api.transactions.update, {
		...edit,
		expectedSplit: {
			accountId: savings,
			date: edit.date,
			memo: '',
			payee: edit.payee,
			lines: splits
		}
	});
	await link();

	expect(await rows(savings)).toMatchObject([
		{ _id: toSavings._id, splits: null, transfer: { accountId: checking } }
	]);
	expect(await t.run((ctx) => ctx.db.query('transactionSplits').collect())).toEqual([]);
	const totals = async () =>
		(await t.run((ctx) => ctx.db.query('monthlyTotals').collect()))
			.map(({ month, accountId, bucket, amount, count }) => ({
				month,
				accountId,
				bucket,
				amount,
				count
			}))
			.sort((a, b) =>
				`${a.month}${a.accountId}${a.bucket}`.localeCompare(`${b.month}${b.accountId}${b.bucket}`)
			);
	const kept = await totals();
	await t.mutation(internal.monthlyTotals.rebuild, {});
	expect(await totals()).toEqual(kept);
});
