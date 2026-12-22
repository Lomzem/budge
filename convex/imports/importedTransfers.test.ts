import { assert, describe, expect, test } from 'vitest';

import { api, internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import {
	publicErrorCode,
	publicErrorOf,
	reviewedTransfer,
	startBudget,
	useOwnerEnv
} from '../test.helper';

useOwnerEnv();

async function budgetWithTwoCashAccounts() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 100_000], Savings: ['cash', 500_000] }
	});
	const { owner } = backend;
	const { Checking: checking, Savings: savings } = backend.accounts;
	const rows = async (accountId: Id<'accounts'>) =>
		(
			await owner.query(api.transactions.functions.list, {
				accountId,
				paginationOpts: { numItems: 50, cursor: null }
			})
		).page.filter((row) => row.payeeName !== 'Starting Balance');
	const importCsv = (
		accountId: Id<'accounts'>,
		row: { date: string; amount: number; bankText: string }
	) => owner.mutation(api.imports.functions.commit, { accountId, source: 'csv', rows: [row] });
	const balances = async () =>
		Object.fromEntries(
			(await owner.query(api.accounts.functions.list, {})).map((row) => [row.name, row.balance])
		);
	const linkTo = async (transferAccountId: Id<'accounts'>, transactionId: Id<'transactions'>) => {
		const candidates = await owner.query(api.transactions.functions.transferCandidates, {
			transferAccountId,
			date: outOfChecking.date,
			amount: outOfChecking.amount
		});
		const selected = candidates.find((candidate) => candidate._id === transactionId);
		assert(selected);
		return { transferTransactionId: selected._id, expectedCandidateRevision: selected.revision };
	};
	return { ...backend, checking, savings, rows, importCsv, balances, linkTo };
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

describe('unlocking a Reconciled Transfer', () => {
	async function reconciledTransfer() {
		const b = await budgetWithTwoCashAccounts();
		const { owner, checking, savings, rows } = b;
		const fields = { accountId: checking, date: outOfChecking.date, payee: '', memo: '' };
		const transactionId = await owner.mutation(api.transactions.functions.create, {
			...fields,
			transferAccountId: savings,
			amount: outOfChecking.amount
		});
		await owner.mutation(api.transactions.functions.setCleared, { transactionId, cleared: true });
		await owner.mutation(api.accounts.functions.reconcile, {
			accountId: checking,
			balance: 75_000,
			date: '2026-08-31'
		});
		const [payment] = await rows(checking);
		assert(payment?.reconciled);
		const expectedTransfer = reviewedTransfer(payment);
		const unlock = () =>
			owner.mutation(api.transactions.functions.unlock, { transactionId, expectedTransfer });
		const save = (pairRevision: string, intent: 'keep' | 'replace') =>
			owner.mutation(api.transactions.functions.update, {
				...fields,
				transactionId,
				amount: -26_000,
				...(intent === 'keep' && { transferAccountId: savings }),
				expectedTransfer: { ...expectedTransfer, pairRevision, intent }
			});
		return { ...b, transactionId, expectedTransfer, unlock, save };
	}

	test('only the revision returned by Unlock permits the reviewed edit', async () => {
		const b = await reconciledTransfer();
		const { transactionId, expectedTransfer } = b;
		for (const review of [undefined, { ...expectedTransfer, amount: 26_000 }]) {
			expect(
				await publicErrorCode(
					b.owner.mutation(api.transactions.functions.unlock, {
						transactionId,
						...(review && { expectedTransfer: review })
					})
				)
			).toBe('INVALID_INPUT');
		}
		const unlocked = await b.unlock();
		assert(unlocked);
		const repeated = await publicErrorOf(b.unlock());
		expect(repeated?.code).toBe('INVALID_INPUT');
		expect(repeated?.message).toMatch(/not Reconciled/i);
		expect(await publicErrorCode(b.save(expectedTransfer.pairRevision, 'keep'))).toBe(
			'INVALID_INPUT'
		);
		await b.save(unlocked.pairRevision, 'keep');
		expect(await b.rows(b.checking)).toMatchObject([
			{ amount: -26_000, cleared: true, reconciled: false }
		]);
		expect(await b.rows(b.savings)).toMatchObject([{ amount: 26_000, cleared: false }]);
	});

	test.each(['before', 'after'])(
		'a bank match %s Unlock still requires a fresh review',
		async (when) => {
			const b = await reconciledTransfer();
			const unlocked = when === 'after' ? await b.unlock() : null;
			const transactionId = b.expectedTransfer.transactionId;
			const flags = { _id: transactionId, approved: true, cleared: false, reconciled: false };
			expect(await b.rows(b.savings)).toMatchObject([{ ...flags, bankRows: [] }]);
			expect(await b.importCsv(b.savings, intoSavings)).toEqual({
				added: 0,
				matched: 1,
				skipped: 0
			});
			await b.owner.mutation(api.transactions.functions.approve, { transactionId });
			await b.owner.mutation(api.transactions.functions.setCleared, {
				transactionId,
				cleared: false
			});
			const state = () => Promise.all([b.rows(b.checking), b.rows(b.savings)]);
			const before = await state();
			expect(before[1]).toMatchObject([{ ...flags, bankRows: [{ matched: true }] }]);
			for (let attempt = 0; attempt < 2; attempt++) {
				if (when === 'before') {
					expect(await publicErrorCode(b.unlock())).toBe('INVALID_INPUT');
				} else {
					assert(unlocked);
					expect(await publicErrorCode(b.save(unlocked.pairRevision, 'keep'))).toBe(
						'INVALID_INPUT'
					);
					expect(await publicErrorCode(b.save(unlocked.pairRevision, 'replace'))).toBe(
						'INVALID_INPUT'
					);
				}
				expect(await state()).toEqual(before);
			}
		}
	);
});

describe('a Transfer from an imported Transaction', () => {
	test("creates the other side uncleared, which that Account's import Matches", async () => {
		const { owner, checking, savings, rows, importCsv, balances } =
			await budgetWithTwoCashAccounts();
		await importCsv(checking, outOfChecking);
		const [imported] = await rows(checking);
		assert(imported !== undefined, 'The import added nothing.');

		await owner.mutation(api.transactions.functions.update, asTransfer(imported, savings));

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
		await owner.mutation(api.transactions.functions.create, notOfferedAlreadyATransferSide);

		expect(
			await owner.query(api.transactions.functions.transferCandidates, {
				transferAccountId: savings,
				date: fromChecking.date,
				amount: fromChecking.amount
			})
		).toEqual([
			{
				_id: toSavings._id,
				revision: expect.any(String) as unknown,
				date: '2026-08-22',
				amount: 25_000,
				payeeName: 'SAMPLE XFER FROM CHK 0001',
				memo: null
			}
		]);
	});

	test('replacing a linked import requires review of a memo changed during confirmation', async () => {
		const { owner, t, checking, savings, rows, importCsv, fromChecking, toSavings, linkTo } =
			await bothImported();
		await owner.mutation(api.transactions.functions.update, {
			...asTransfer(fromChecking, savings),
			...(await linkTo(savings, toSavings._id))
		});
		const card = await owner.mutation(api.accounts.functions.create, {
			name: 'Card',
			kind: 'creditCard',
			startingBalance: -40_000
		});
		await importCsv(card, intoSavings);
		const [candidate] = await rows(card);
		assert(candidate);
		await owner.mutation(api.transactions.functions.approve, { transactionId: candidate._id });
		const draft = {
			...asTransfer(fromChecking, card),
			memo: 'Reviewed payment',
			expectedTransfer: {
				...reviewedTransfer((await rows(checking))[0]),
				intent: 'replace' as const
			}
		};
		const frozen = { ...draft, ...(await linkTo(card, candidate._id)) };
		await owner.mutation(api.transactions.functions.update, {
			transactionId: candidate._id,
			accountId: card,
			amount: candidate.amount,
			date: candidate.date,
			payee: candidate.payeeName ?? '',
			memo: 'Keep this receipt'
		});
		const state = () =>
			t.run(async (ctx) => ({
				transactions: await ctx.db.query('transactions').collect(),
				imports: await ctx.db.query('imports').collect(),
				totals: await ctx.db.query('monthlyTotals').collect()
			}));
		const before = await state();
		expect(await publicErrorCode(owner.mutation(api.transactions.functions.update, frozen))).toBe(
			'INVALID_INPUT'
		);
		expect(await state()).toEqual(before);

		await owner.mutation(api.transactions.functions.update, {
			...draft,
			...(await linkTo(card, candidate._id))
		});
		expect(await rows(checking)).toMatchObject([
			{ _id: fromChecking._id, transfer: { transactionId: candidate._id } }
		]);
		expect(await rows(savings)).toEqual([]);
		expect(await rows(card)).toMatchObject([
			{
				_id: candidate._id,
				transfer: { transactionId: fromChecking._id },
				memo: draft.memo,
				date: draft.date,
				bankRows: [{ bankText: intoSavings.bankText }]
			}
		]);
	});

	test('creating a transfer refuses an unreviewed, different or redated import', async () => {
		const { owner, checking, savings, rows, importCsv, linkTo } = await budgetWithTwoCashAccounts();
		await importCsv(savings, intoSavings);
		await importCsv(savings, { ...intoSavings, bankText: 'SECOND DEPOSIT', date: '2026-08-21' });
		const [first, second] = await rows(savings);
		assert(first && second);
		await owner.mutation(api.transactions.functions.approve, { transactionId: first._id });
		const draft = {
			accountId: checking,
			transferAccountId: savings,
			date: outOfChecking.date,
			amount: outOfChecking.amount,
			payee: '',
			memo: 'Payment'
		};
		const reviewed = await linkTo(savings, first._id);
		const state = () => Promise.all([rows(checking), rows(savings)]);
		const before = await state();
		for (const link of [
			{ transferTransactionId: first._id },
			{ expectedCandidateRevision: reviewed.expectedCandidateRevision },
			{ ...reviewed, transferTransactionId: second._id }
		]) {
			expect(
				await publicErrorCode(
					owner.mutation(api.transactions.functions.create, { ...draft, ...link })
				)
			).toBe('INVALID_INPUT');
			expect(await state()).toEqual(before);
		}
		const removed = await linkTo(savings, second._id);
		await owner.mutation(api.transactions.functions.remove, { transactionId: second._id });
		const afterRemoval = await state();
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.create, { ...draft, ...removed })
			)
		).toBe('INVALID_INPUT');
		expect(await state()).toEqual(afterRemoval);
		await owner.mutation(api.transactions.functions.update, {
			transactionId: first._id,
			accountId: savings,
			date: '2026-08-23',
			amount: first.amount,
			payee: first.payeeName ?? '',
			memo: ''
		});
		const afterEdit = await state();
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.create, { ...draft, ...reviewed })
			)
		).toBe('INVALID_INPUT');
		expect(await state()).toEqual(afterEdit);
		const created = await owner.mutation(api.transactions.functions.create, {
			...draft,
			...(await linkTo(savings, first._id))
		});
		expect(await rows(checking)).toMatchObject([
			{ _id: created, transfer: { transactionId: first._id } }
		]);
		expect((await rows(savings)).find((row) => row._id === first._id)).toMatchObject({
			transfer: { transactionId: created },
			date: draft.date,
			memo: draft.memo
		});
	});

	test('moving an import and reversing its sign cannot link it to itself', async () => {
		const { owner, checking, savings, rows, linkTo, toSavings } = await bothImported();
		const before = await rows(savings);
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.update, {
					...asTransfer(toSavings, savings),
					accountId: checking,
					amount: -toSavings.amount,
					...(await linkTo(savings, toSavings._id))
				})
			)
		).toBe('INVALID_INPUT');
		expect(await rows(savings)).toEqual(before);
	});

	test('linking it makes one pair without a third Transaction', async () => {
		const { owner, checking, savings, rows, balances, fromChecking, toSavings, linkTo } =
			await bothImported();

		await owner.mutation(api.transactions.functions.update, {
			...asTransfer(fromChecking, savings),
			...(await linkTo(savings, toSavings._id))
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

	test.each(['dialog', 'inline'])(
		'a new bank match on the other side invalidates %s replacement until reviewed',
		async (path) => {
			const { owner, checking, savings, rows, importCsv, fromChecking, toSavings, linkTo } =
				await bothImported();
			await owner.mutation(api.transactions.functions.update, asTransfer(fromChecking, savings));
			const review = async () => reviewedTransfer((await rows(checking))[0]);
			const original = await review();
			const link = await linkTo(savings, toSavings._id);
			const confirm = (pair: typeof original) =>
				path === 'dialog'
					? owner.mutation(api.transactions.functions.update, {
							...asTransfer(fromChecking, savings),
							...link,
							expectedTransfer: { ...pair, intent: 'replace' }
						})
					: owner.mutation(api.transactions.functions.categorize, {
							transactionId: fromChecking._id,
							choice: { kind: 'uncategorized' },
							replaceTransfer: pair
						});

			const transactionId = original.transactionId;
			const flags = { approved: true, cleared: false, reconciled: false };
			expect((await rows(savings)).find((row) => row._id === transactionId)).toMatchObject({
				...flags,
				bankRows: []
			});
			const match = { ...intoSavings, bankText: 'SECOND DEPOSIT' };
			expect(await importCsv(savings, match)).toEqual({ added: 0, matched: 1, skipped: 0 });
			await owner.mutation(api.transactions.functions.approve, { transactionId });
			await owner.mutation(api.transactions.functions.setCleared, {
				transactionId,
				cleared: false
			});
			const state = () => Promise.all([rows(checking), rows(savings)]);
			const before = await state();
			expect(before[1].find((row) => row._id === transactionId)).toMatchObject({
				...flags,
				transfer: { transactionId: fromChecking._id },
				bankRows: [{ bankText: match.bankText, matched: true }]
			});
			for (let attempt = 0; attempt < 2; attempt++) {
				expect(await publicErrorCode(confirm(original))).toBe('INVALID_INPUT');
				expect(await state()).toEqual(before);
			}

			await confirm(await review());
			expect(await rows(checking)).toMatchObject([
				{
					_id: fromChecking._id,
					transfer: path === 'dialog' ? { transactionId: toSavings._id } : null
				}
			]);
			expect(await rows(savings)).toMatchObject([
				{
					_id: toSavings._id,
					transfer: path === 'dialog' ? { transactionId: fromChecking._id } : null
				}
			]);
		}
	);

	test('linking an import in place of a created side requires consent and invalidates the old confirmation', async () => {
		const { owner, checking, savings, rows, fromChecking, toSavings, linkTo } =
			await bothImported();
		await owner.mutation(api.transactions.functions.update, asTransfer(fromChecking, savings));
		const deposits = await rows(savings);
		expect(deposits).toHaveLength(2);
		const created = deposits.find((side) => side._id !== toSavings._id);
		assert(created);
		const change = {
			transactionId: fromChecking._id,
			choice: { kind: 'uncategorized' } as const,
			replaceTransfer: reviewedTransfer((await rows(checking))[0])
		};
		expect(change.replaceTransfer.transactionId).toBe(created._id);

		const link = {
			...asTransfer(fromChecking, savings),
			...(await linkTo(savings, toSavings._id))
		};
		const state = () => Promise.all([rows(checking), rows(savings)]);
		const beforeLinking = await state();
		expect(await publicErrorCode(owner.mutation(api.transactions.functions.update, link))).toBe(
			'INVALID_INPUT'
		);
		expect(await state()).toEqual(beforeLinking);
		await owner.mutation(api.transactions.functions.update, {
			...link,
			expectedTransfer: { ...change.replaceTransfer, intent: 'replace' }
		});

		expect(await rows(savings)).toMatchObject([
			{ _id: toSavings._id, transfer: { accountId: fromChecking.accountId } }
		]);
		const before = await state();
		expect(
			await publicErrorCode(owner.mutation(api.transactions.functions.categorize, change))
		).toBe('INVALID_INPUT');
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.update, {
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
			await owner.mutation(api.transactions.functions.create, {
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
				owner.mutation(api.transactions.functions.update, {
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
		const { owner, checking, savings, rows, importCsv, linkTo } = await budgetWithTwoCashAccounts();
		const budget = () =>
			owner.query(api.budget.functions.month, { month: '2026-08', today: '2026-08-31' });
		const before = await budget();

		await importCsv(checking, outOfChecking);
		if (path === 'link-existing') await importCsv(savings, intoSavings);
		const [fromChecking] = await rows(checking);
		const [toSavings] = await rows(savings);
		assert(fromChecking !== undefined, 'The import added nothing.');
		await owner.mutation(api.transactions.functions.update, {
			...asTransfer(fromChecking, savings),
			...(path === 'link-existing' && toSavings ? await linkTo(savings, toSavings._id) : {})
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
			const card = await backend.owner.mutation(api.accounts.functions.create, {
				name: 'Discover',
				kind: 'creditCard',
				startingBalance: -40_000
			});
			const budget = () =>
				backend.owner.query(api.budget.functions.month, { month: '2026-08', today: '2026-08-31' });
			return { ...backend, card, budget };
		};
		const byHand = await budgetWithCard();
		await byHand.owner.mutation(api.transactions.functions.create, {
			accountId: byHand.checking,
			transferAccountId: byHand.card,
			date: outOfChecking.date,
			amount: outOfChecking.amount,
			payee: '',
			memo: ''
		});

		const { owner, checking, card, rows, importCsv, balances, budget, linkTo } =
			await budgetWithCard();
		const intoCard = { ...intoSavings, bankText: 'SAMPLE PAYMENT THANK YOU' };
		await importCsv(checking, outOfChecking);
		if (path === 'link-existing') await importCsv(card, intoCard);
		const [fromChecking] = await rows(checking);
		const [toCard] = await rows(card);
		assert(fromChecking !== undefined, 'The import added nothing.');
		await owner.mutation(api.transactions.functions.update, {
			...asTransfer(fromChecking, card),
			...(path === 'link-existing' && toCard ? await linkTo(card, toCard._id) : {})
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
	const { owner, t, checking, savings, rows, importCsv, linkTo } =
		await budgetWithTwoCashAccounts();
	const everyday = await owner.mutation(api.categories.functions.createGroup, { name: 'Everyday' });
	const category = (name: string) =>
		owner.mutation(api.categories.functions.create, { groupId: everyday, name });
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
	const reviewed = await linkTo(savings, toSavings._id);
	await owner.mutation(api.transactions.functions.update, { ...edit, splits });
	const link = (choice: typeof reviewed) =>
		owner.mutation(api.transactions.functions.update, {
			...asTransfer(fromChecking, savings),
			...choice
		});
	expect(await publicErrorCode(link(reviewed))).toBe('INVALID_INPUT');
	expect(await rows(savings)).toMatchObject([{ _id: toSavings._id, splits, transfer: null }]);
	expect(await rows(checking)).toMatchObject([{ _id: fromChecking._id, transfer: null }]);

	await owner.mutation(api.transactions.functions.update, {
		...edit,
		expectedSplit: {
			accountId: savings,
			date: edit.date,
			memo: '',
			payee: edit.payee,
			lines: splits
		}
	});
	await link(await linkTo(savings, toSavings._id));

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
	await t.mutation(internal.maintenance.migrations.rebuildMonthlyTotals, {});
	expect(await totals()).toEqual(kept);
});
