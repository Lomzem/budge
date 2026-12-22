import { assert, describe, expect, test } from 'vitest';

import { api } from '../_generated/api';
import { publicErrorCode, startBudget, useOwnerEnv } from '../test.helper';

useOwnerEnv();

async function budgetWithCard() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 300_000], Card: ['creditCard', -20_000] },
		groups: { Everyday: ['Groceries', 'Household'] }
	});
	const { owner } = backend;
	const { Checking: checking, Card: card } = backend.accounts;
	const { Groceries: groceries, Household: household } = backend.categories;
	await owner.mutation(api.budget.functions.setAssigned, {
		month: '2026-08',
		categoryId: groceries,
		amount: 5_000
	});
	const view = (month = '2026-08') =>
		owner.query(api.budget.functions.month, { month, today: '2026-08-31' });
	return { ...backend, checking, card, groceries, household, view };
}

const shop = { date: '2026-08-14', payee: 'Sample Warehouse', memo: '' };

test('a split card purchase gives the same budget as a Transaction per line', async () => {
	const split = await budgetWithCard();
	await split.owner.mutation(api.transactions.functions.create, {
		accountId: split.card,
		...shop,
		amount: -9_000,
		splits: [
			{ categoryId: split.groceries, amount: -6_500, memo: 'Food' },
			{ categoryId: split.household, amount: -2_500, memo: '' }
		]
	});

	const separate = await budgetWithCard();
	for (const [categoryId, amount] of [
		[separate.groceries, -6_500],
		[separate.household, -2_500]
	] as const) {
		await separate.owner.mutation(api.transactions.functions.create, {
			accountId: separate.card,
			...shop,
			amount,
			categoryId
		});
	}

	const budget = await split.view();
	expect(budget).toEqual(await separate.view());
	const rows = budget.groups.flatMap((g) => g.categories);
	expect(rows.find((c) => c.name === 'Card')).toMatchObject({ activity: 9_000 });
	expect(rows.find((c) => c.name === 'Groceries')).toMatchObject({ available: -1_500 });
	expect(budget.uncategorizedCount).toBe(0);
});

async function activityIn(b: Awaited<ReturnType<typeof budgetWithCard>>, month: string) {
	const budget = await b.view(month);
	return Object.fromEntries(
		budget.groups.flatMap((g) => g.categories).map((c) => [c.name, c.activity])
	);
}

describe('a split', () => {
	test('only an edit based on the saved split can replace or remove its lines', async () => {
		const { owner, checking, groceries, household } = await budgetWithCard();
		const fields = { ...shop, accountId: checking, amount: -9_000 };
		const transactionId = await owner.mutation(api.transactions.functions.create, fields);
		const plain = { transactionId, ...fields, categoryId: groceries };
		const food = { categoryId: groceries, amount: -6_500, memo: 'Food' };
		const supplies = { categoryId: household, amount: -2_500, memo: '' };
		const splits = [food, supplies];
		const edit = { transactionId, ...fields, splits };
		await owner.mutation(api.transactions.functions.update, edit);
		const saved = async () =>
			(
				await owner.query(api.transactions.functions.list, {
					accountId: checking,
					paginationOpts: { numItems: 10, cursor: null }
				})
			).page.find((row) => row._id === transactionId);
		const before = await saved();
		expect(await publicErrorCode(owner.mutation(api.transactions.functions.update, plain))).toBe(
			'INVALID_INPUT'
		);
		for (const expectedSplits of [
			[{ ...food, categoryId: household }, supplies],
			[
				{ ...food, amount: -6_000 },
				{ ...supplies, amount: -3_000 }
			],
			[food, { ...supplies, memo: 'Soap' }]
		]) {
			expect(
				await publicErrorCode(
					owner.mutation(api.transactions.functions.update, {
						...edit,
						expectedSplit: { ...shop, accountId: checking, lines: expectedSplits },
						splits: [supplies, food]
					})
				)
			).toBe('INVALID_INPUT');
		}
		expect(await saved()).toEqual(before);
		await owner.mutation(api.transactions.functions.update, {
			...plain,
			expectedSplit: { ...shop, accountId: checking, lines: splits }
		});
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.update, {
					...edit,
					expectedSplit: { ...shop, accountId: checking, lines: splits }
				})
			)
		).toBe('INVALID_INPUT');
		expect(await saved()).toMatchObject({ categoryId: groceries, splits: null });
	});

	test.each([
		['date', { date: '2026-09-02' }],
		['memo', { memo: 'Receipt' }],
		['payee', { payee: 'Sample Market' }]
	] as const)(
		'a changed parent %s protects unchanged lines against stale edits and removal',
		async (_, revision) => {
			const { owner, checking, groceries, household, view } = await budgetWithCard();
			const splits = [
				{ categoryId: groceries, amount: -6_500, memo: 'Food' },
				{ categoryId: household, amount: -2_500, memo: '' }
			];
			const fields = { ...shop, accountId: checking, amount: -9_000 };
			const transactionId = await owner.mutation(api.transactions.functions.create, {
				...fields,
				splits
			});
			const edit = {
				...fields,
				transactionId,
				expectedSplit: { ...shop, accountId: checking, lines: splits }
			};
			await owner.mutation(api.transactions.functions.update, { ...edit, splits, ...revision });
			const state = () =>
				Promise.all([
					owner.query(api.transactions.functions.list, {
						accountId: checking,
						paginationOpts: { numItems: 10, cursor: null }
					}),
					view()
				]);
			const before = await state();
			for (const change of [{ splits: splits.toReversed() }, { categoryId: groceries }]) {
				expect(
					await publicErrorCode(
						owner.mutation(api.transactions.functions.update, { ...edit, ...change })
					)
				).toBe('INVALID_INPUT');
				expect(await state()).toEqual(before);
			}
		}
	);

	test("is refused unless its lines add up to the Transaction's amount", async () => {
		const b = await budgetWithCard();
		const entered = {
			accountId: b.checking,
			...shop,
			amount: -9_000,
			splits: [
				{ categoryId: b.groceries, amount: -6_500, memo: '' },
				{ categoryId: b.household, amount: -2_000, memo: '' }
			]
		};

		expect(
			await publicErrorCode(b.owner.mutation(api.transactions.functions.create, entered))
		).toBe('INVALID_INPUT');
		const transactionId = await b.owner.mutation(api.transactions.functions.create, {
			...entered,
			amount: -8_500
		});
		expect(
			await publicErrorCode(
				b.owner.mutation(api.transactions.functions.update, {
					transactionId,
					...entered,
					expectedSplit: { ...shop, accountId: entered.accountId, lines: entered.splits }
				})
			)
		).toBe('INVALID_INPUT');
		expect(await activityIn(b, '2026-08')).toMatchObject({ Groceries: -6_500, Household: -2_000 });
	});

	test('is refused with one line, a Category of its own, or as a Transfer', async () => {
		const b = await budgetWithCard();
		const lines = [
			{ categoryId: b.groceries, amount: -6_500, memo: '' },
			{ categoryId: b.household, amount: -2_500, memo: '' }
		];
		const attempts = [
			{ accountId: b.checking, ...shop, amount: -6_500, splits: lines.slice(0, 1) },
			{ accountId: b.checking, ...shop, amount: -9_000, categoryId: b.groceries, splits: lines },
			{
				accountId: b.checking,
				...shop,
				payee: '',
				amount: -9_000,
				transferAccountId: b.card,
				splits: lines
			}
		];
		for (const attempt of attempts) {
			expect(
				await publicErrorCode(b.owner.mutation(api.transactions.functions.create, attempt))
			).toBe('INVALID_INPUT');
		}
	});

	test('moves its lines with it to a new date, and can be un-split or deleted', async () => {
		const b = await budgetWithCard();
		const entered = {
			accountId: b.card,
			...shop,
			amount: -9_000,
			splits: [
				{ categoryId: b.groceries, amount: -6_500, memo: 'Food' },
				{ categoryId: b.household, amount: -2_500, memo: 'Soap' }
			]
		};
		const transactionId = await b.owner.mutation(api.transactions.functions.create, entered);

		await b.owner.mutation(api.transactions.functions.update, {
			transactionId,
			...entered,
			expectedSplit: { ...shop, accountId: entered.accountId, lines: entered.splits },
			date: '2026-09-02'
		});
		expect(await activityIn(b, '2026-08')).toMatchObject({ Groceries: 0, Household: 0, Card: 0 });
		expect(await activityIn(b, '2026-09')).toMatchObject({
			Groceries: -6_500,
			Household: -2_500,
			Card: 9_000
		});

		const { splits, ...unsplit } = entered;
		await b.owner.mutation(api.transactions.functions.update, {
			transactionId,
			...unsplit,
			expectedSplit: { ...shop, date: '2026-09-02', accountId: entered.accountId, lines: splits },
			categoryId: b.household
		});
		expect(await activityIn(b, '2026-08')).toMatchObject({
			Groceries: 0,
			Household: -9_000,
			Card: 9_000
		});

		await b.owner.mutation(api.transactions.functions.update, {
			transactionId,
			...unsplit,
			splits
		});
		await b.owner.mutation(api.transactions.functions.remove, { transactionId });
		expect(await activityIn(b, '2026-08')).toMatchObject({ Groceries: 0, Household: 0, Card: 0 });
	});
});

test('a split inflow waits for its date before its Ready to Assign line counts', async () => {
	const b = await budgetWithCard();
	const { readyToAssignId } = await b.owner.query(api.categories.functions.list, {});
	assert(readyToAssignId !== null, 'Ready to Assign was not created.');
	const before = (await b.view()).readyToAssign;

	await b.owner.mutation(api.transactions.functions.create, {
		accountId: b.checking,
		date: '2026-09-04',
		payee: 'Sample Employer',
		amount: 100_000,
		memo: '',
		splits: [
			{ categoryId: readyToAssignId, amount: 80_000, memo: '' },
			{ categoryId: b.groceries, amount: 20_000, memo: 'Reimbursed' }
		]
	});

	expect((await b.view()).readyToAssign).toEqual({
		amount: before.amount,
		uncategorized: before.uncategorized,
		breakdown: {
			...before.breakdown,
			income: before.breakdown.income + 80_000,
			futureIncomeExcluded: 80_000
		}
	});
	const later = await b.owner.query(api.budget.functions.month, {
		month: '2026-09',
		today: '2026-09-04'
	});
	expect(later.readyToAssign).toMatchObject({
		amount: before.amount + 80_000,
		uncategorized: before.uncategorized,
		breakdown: {
			income: before.breakdown.income + 80_000,
			futureIncomeExcluded: 0
		}
	});
});

test('the Transaction list shows a split with its lines in place of a Category', async () => {
	const b = await budgetWithCard();
	await b.owner.mutation(api.transactions.functions.create, {
		accountId: b.card,
		...shop,
		amount: -9_000,
		splits: [
			{ categoryId: b.groceries, amount: -6_500, memo: ' Food ' },
			{ categoryId: b.household, amount: -2_500, memo: '' }
		]
	});

	const { page } = await b.owner.query(api.transactions.functions.list, {
		accountId: b.card,
		paginationOpts: { numItems: 10, cursor: null }
	});
	expect(page.find((row) => row.payeeName === 'Sample Warehouse')).toMatchObject({
		categoryId: null,
		categoryName: null,
		splits: [
			{ categoryId: b.groceries, categoryName: 'Groceries', amount: -6_500, memo: 'Food' },
			{ categoryId: b.household, categoryName: 'Household', amount: -2_500, memo: null }
		]
	});
});
