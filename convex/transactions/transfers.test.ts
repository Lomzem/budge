import { assert, describe, expect, test } from 'vitest';

import { api } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import { publicErrorCode, reviewedTransfer, startBudget, useOwnerEnv } from '../test.helper';

useOwnerEnv();

async function budgetWithThreeAccounts() {
	const backend = await startBudget({
		accounts: {
			Checking: ['cash', 100_000],
			Savings: ['cash', 500_000],
			Card: ['creditCard', -20_000],
			Wallet: ['cash', 10_000]
		}
	});
	const { owner } = backend;
	const { Checking: checking, Savings: savings, Card: card, Wallet: wallet } = backend.accounts;
	const balances = async () =>
		Object.fromEntries(
			(await owner.query(api.accounts.functions.list, {})).map((row) => [row.name, row.balance])
		);
	const rows = async (accountId: Id<'accounts'>) =>
		(
			await owner.query(api.transactions.functions.list, {
				accountId,
				paginationOpts: { numItems: 50, cursor: null }
			})
		).page.filter((row) => row.payeeName !== 'Starting Balance');
	return { ...backend, checking, savings, card, wallet, balances, rows };
}

const toSavings = { date: '2026-08-20', amount: -25_000, payee: '', memo: 'Rainy day' };

describe('a Transfer', () => {
	test('appears in both Accounts with opposite amounts, each naming the other', async () => {
		const { owner, checking, savings, balances, rows } = await budgetWithThreeAccounts();

		const fromChecking = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			transferAccountId: savings,
			...toSavings
		});

		expect(await balances()).toMatchObject({ Checking: 75_000, Savings: 525_000 });
		expect(await rows(checking)).toMatchObject([
			{
				date: '2026-08-20',
				amount: -25_000,
				categoryId: null,
				memo: 'Rainy day',
				transfer: { accountId: savings, accountName: 'Savings' }
			}
		]);
		expect(await rows(savings)).toMatchObject([
			{
				date: '2026-08-20',
				amount: 25_000,
				categoryId: null,
				memo: 'Rainy day',
				transfer: { transactionId: fromChecking, accountId: checking, accountName: 'Checking' }
			}
		]);
	});

	test('between Cash Accounts, dated today or still ahead, leaves Ready to Assign and every Category unchanged', async () => {
		const { owner, checking, savings } = await budgetWithThreeAccounts();
		const groupId = await owner.mutation(api.categories.functions.createGroup, {
			name: 'Everyday'
		});
		const groceries = await owner.mutation(api.categories.functions.create, {
			groupId,
			name: 'Groceries'
		});
		await owner.mutation(api.budget.functions.setAssigned, {
			month: '2026-08',
			categoryId: groceries,
			amount: 30_000
		});
		const today = '2026-08-15';
		const budget = () => owner.query(api.budget.functions.month, { month: '2026-08', today });
		const before = await budget();

		await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			transferAccountId: savings,
			...toSavings,
			date: today
		});
		const inflowSideWaitingForItsDate = {
			accountId: savings,
			transferAccountId: checking,
			...toSavings,
			date: '2026-08-20'
		};
		await owner.mutation(api.transactions.functions.create, inflowSideWaitingForItsDate);

		expect(await budget()).toEqual(before);
		const cashOnlySinceTheCardsStartingDebtTouchesNoCategory = {
			amount: 580_000,
			uncategorized: 0
		};
		expect(before.readyToAssign).toMatchObject(cashOnlySinceTheCardsStartingDebtTouchesNoCategory);
	});

	test.each([
		['to its own Account', { transferAccountId: 'self' }],
		['with a Category', { categoryId: 'groceries' }],
		['with a Payee', { payee: 'Sample Bank' }]
	] as const)('refuses one %s', async (_, change) => {
		const { owner, checking, savings } = await budgetWithThreeAccounts();
		const groupId = await owner.mutation(api.categories.functions.createGroup, {
			name: 'Everyday'
		});
		const groceries = await owner.mutation(api.categories.functions.create, {
			groupId,
			name: 'Groceries'
		});

		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.create, {
					accountId: checking,
					...toSavings,
					transferAccountId: 'transferAccountId' in change ? checking : savings,
					...('categoryId' in change ? { categoryId: groceries } : {}),
					...('payee' in change ? { payee: change.payee } : {})
				})
			)
		).toBe('INVALID_INPUT');
	});

	test.each([
		['from the Cash Account', 'checking', 'card', -25_000],
		['from the card', 'card', 'checking', 25_000]
	] as const)(
		'pays a card with money from a Cash Account, entered %s',
		async (_, accountId, transferAccountId, amount) => {
			const accounts = await budgetWithThreeAccounts();

			await accounts.owner.mutation(api.transactions.functions.create, {
				...toSavings,
				amount,
				accountId: accounts[accountId],
				transferAccountId: accounts[transferAccountId]
			});

			expect(await accounts.balances()).toMatchObject({ Checking: 75_000, Card: 5_000 });
		}
	);

	test.each([
		['moving money from a card into a Cash Account', 'card', 'checking', -25_000],
		['moving money from a Cash Account out of a card', 'checking', 'card', 25_000],
		['between two cards', 'card', 'otherCard', -25_000]
	] as const)('refuses one %s', async (_, accountId, transferAccountId, amount) => {
		const accounts = await budgetWithThreeAccounts();
		const otherCard = await accounts.owner.mutation(api.accounts.functions.create, {
			name: 'Other Card',
			kind: 'creditCard',
			startingBalance: 0
		});
		const ids = { ...accounts, otherCard };

		expect(
			await publicErrorCode(
				accounts.owner.mutation(api.transactions.functions.create, {
					...toSavings,
					amount,
					accountId: ids[accountId],
					transferAccountId: ids[transferAccountId]
				})
			)
		).toBe('INVALID_INPUT');
	});
});

describe('changing one side of a Transfer', () => {
	async function transferred() {
		const backend = await budgetWithThreeAccounts();
		const { owner, checking, savings } = backend;
		const fromChecking = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			transferAccountId: savings,
			...toSavings
		});
		const [intoSavings] = await backend.rows(savings);
		assert(intoSavings !== undefined, 'The Transfer has no Savings side.');
		const withdrawal = reviewedTransfer((await backend.rows(checking))[0]);
		const deposit = reviewedTransfer(intoSavings);
		return { ...backend, fromChecking, intoSavings: intoSavings._id, withdrawal, deposit };
	}

	test('inline categorization requires consent to remove the other side', async () => {
		const {
			owner,
			fromChecking,
			rows,
			savings,
			wallet,
			intoSavings,
			withdrawal: replaceTransfer
		} = await transferred();
		await owner.mutation(api.transactions.functions.categorize, {
			transactionId: fromChecking,
			choice: { kind: 'transfer', accountId: savings }
		});
		const change = { transactionId: fromChecking, choice: { kind: 'uncategorized' } as const };
		expect(
			await publicErrorCode(owner.mutation(api.transactions.functions.categorize, change))
		).toBe('INVALID_INPUT');
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.categorize, {
					...change,
					replaceTransfer: { ...replaceTransfer, accountId: wallet }
				})
			)
		).toBe('INVALID_INPUT');
		expect(await rows(savings)).toMatchObject([{ _id: intoSavings, amount: 25_000 }]);
		await owner.mutation(api.transactions.functions.categorize, { ...change, replaceTransfer });
		expect(await rows(savings)).toEqual([]);
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.categorize, {
					...change,
					replaceTransfer,
					choice: { kind: 'transfer', accountId: wallet }
				})
			)
		).toBe('INVALID_INPUT');
		expect(await rows(wallet)).toEqual([]);
	});

	test.each([-40_000, 25_000])(
		'rejects inline consent after the amount changes to %i',
		async (amount) => {
			const { owner, fromChecking, withdrawal, checking, savings, rows, balances } =
				await transferred();
			const change = {
				transactionId: fromChecking,
				choice: { kind: 'uncategorized' } as const,
				replaceTransfer: withdrawal
			};
			await owner.mutation(api.transactions.functions.update, {
				...toSavings,
				expectedTransfer: { ...withdrawal, intent: 'keep' },
				transactionId: fromChecking,
				accountId: checking,
				transferAccountId: savings,
				amount
			});
			const state = () => Promise.all([rows(checking), rows(savings), balances()]);
			const before = await state();
			expect(
				await publicErrorCode(owner.mutation(api.transactions.functions.categorize, change))
			).toBe('INVALID_INPUT');
			expect(await state()).toEqual(before);
			await owner.mutation(api.transactions.functions.categorize, {
				...change,
				replaceTransfer: { ...change.replaceTransfer, amount: -amount }
			});
			expect(await rows(savings)).toEqual([]);
		}
	);

	test.each([
		['date', { date: '2026-09-02' }],
		['memo', { memo: '' }]
	] as const)(
		'a %s change on the deposit invalidates pending edits of the withdrawal',
		async (_, revision) => {
			const {
				owner,
				checking,
				savings,
				fromChecking,
				intoSavings,
				rows,
				balances,
				withdrawal: replaceTransfer,
				deposit
			} = await transferred();
			const withdrawal = { ...toSavings, accountId: checking, transactionId: fromChecking };
			await owner.mutation(api.transactions.functions.update, {
				...toSavings,
				expectedTransfer: { ...deposit, intent: 'keep' },
				transactionId: intoSavings,
				accountId: savings,
				amount: 25_000,
				transferAccountId: checking,
				...revision
			});
			const state = () => Promise.all([rows(checking), rows(savings), balances()]);
			const before = await state();
			for (const edit of [
				{ ...withdrawal, transferAccountId: savings, amount: -10_000 },
				{
					...withdrawal,
					transferAccountId: savings,
					amount: -10_000,
					expectedTransfer: { ...replaceTransfer, intent: 'keep' as const }
				},
				{ ...withdrawal, expectedTransfer: { ...replaceTransfer, intent: 'replace' as const } }
			]) {
				expect(await publicErrorCode(owner.mutation(api.transactions.functions.update, edit))).toBe(
					'INVALID_INPUT'
				);
				expect(await state()).toEqual(before);
			}
			expect(
				await publicErrorCode(
					owner.mutation(api.transactions.functions.categorize, {
						transactionId: fromChecking,
						choice: { kind: 'uncategorized' },
						replaceTransfer
					})
				)
			).toBe('INVALID_INPUT');
			expect(await state()).toEqual(before);
		}
	);

	test('a plain edit cannot remove a Transfer linked after the editor opened', async () => {
		const { owner, checking, savings, rows, balances } = await budgetWithThreeAccounts();
		const account = { ...toSavings, accountId: checking };
		const transactionId = await owner.mutation(api.transactions.functions.create, account);
		const edit = { ...account, transactionId, memo: 'Edited before linking' };
		await owner.mutation(api.transactions.functions.categorize, {
			transactionId,
			choice: { kind: 'transfer', accountId: savings }
		});
		const state = () => Promise.all([rows(checking), rows(savings), balances()]);
		const before = await state();
		expect(await publicErrorCode(owner.mutation(api.transactions.functions.update, edit))).toBe(
			'INVALID_INPUT'
		);
		expect(await state()).toEqual(before);
		const [other] = await rows(savings);
		assert(other);
		const pair = reviewedTransfer((await rows(checking))[0]);
		expect(pair.transactionId).toBe(other._id);
		await owner.mutation(api.transactions.functions.update, {
			...edit,
			expectedTransfer: { ...pair, intent: 'replace' }
		});
		expect(await rows(savings)).toEqual([]);
		expect(await rows(checking)).toMatchObject([
			{ _id: transactionId, memo: edit.memo, transfer: null }
		]);
	});

	test('editing the amount and date on one side changes the other', async () => {
		const { owner, checking, savings, intoSavings, balances, rows, deposit } = await transferred();

		await owner.mutation(api.transactions.functions.update, {
			transactionId: intoSavings,
			expectedTransfer: { ...deposit, intent: 'keep' },
			accountId: savings,
			transferAccountId: checking,
			...toSavings,
			date: '2026-09-02',
			amount: 40_000
		});

		expect(await balances()).toMatchObject({ Checking: 60_000, Savings: 540_000 });
		expect(await rows(checking)).toMatchObject([{ date: '2026-09-02', amount: -40_000 }]);
		expect(await rows(savings)).toMatchObject([{ date: '2026-09-02', amount: 40_000 }]);
	});

	test('moving either side to another Account moves that side, still linked', async () => {
		const { owner, checking, savings, wallet, intoSavings, deposit, balances, rows } =
			await transferred();
		const move = {
			...toSavings,
			transactionId: intoSavings,
			accountId: savings,
			transferAccountId: wallet,
			amount: 25_000
		};
		expect(await publicErrorCode(owner.mutation(api.transactions.functions.update, move))).toBe(
			'INVALID_INPUT'
		);
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.update, {
					...move,
					expectedTransfer: { ...deposit, intent: 'keep' }
				})
			)
		).toBe('INVALID_INPUT');
		await owner.mutation(api.transactions.functions.update, {
			...move,
			expectedTransfer: { ...deposit, intent: 'replace' }
		});
		expect(await balances()).toMatchObject({
			Checking: 100_000,
			Savings: 525_000,
			Wallet: -15_000
		});
		expect(await rows(checking)).toEqual([]);
		expect(await rows(wallet)).toMatchObject([
			{ amount: -25_000, transfer: { accountId: savings, accountName: 'Savings' } }
		]);

		await owner.mutation(api.transactions.functions.update, {
			...move,
			accountId: checking,
			expectedTransfer: { ...reviewedTransfer((await rows(savings))[0]), intent: 'keep' }
		});
		expect(await balances()).toMatchObject({
			Checking: 125_000,
			Savings: 500_000,
			Wallet: -15_000
		});
		expect(await rows(savings)).toEqual([]);
		expect(await rows(wallet)).toMatchObject([
			{ amount: -25_000, transfer: { accountId: checking, accountName: 'Checking' } }
		]);
	});

	test('keeps whether each side is Cleared', async () => {
		const { owner, checking, savings, fromChecking, rows, withdrawal } = await transferred();
		await owner.mutation(api.transactions.functions.setCleared, {
			transactionId: fromChecking,
			cleared: true
		});

		const edit = {
			transactionId: fromChecking,
			accountId: checking,
			transferAccountId: savings,
			...toSavings,
			memo: 'Moved early'
		};
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.update, {
					...edit,
					expectedTransfer: { ...withdrawal, intent: 'keep' }
				})
			)
		).toBe('INVALID_INPUT');
		await owner.mutation(api.transactions.functions.update, {
			...edit,
			expectedTransfer: { ...reviewedTransfer((await rows(checking))[0]), intent: 'keep' }
		});

		expect(await rows(checking)).toMatchObject([{ cleared: true, memo: 'Moved early' }]);
		expect(await rows(savings)).toMatchObject([{ cleared: false, memo: 'Moved early' }]);
	});

	test('deleting either side deletes both', async () => {
		const { owner, intoSavings, fromChecking, balances, rows, checking, savings } =
			await transferred();

		await owner.mutation(api.transactions.functions.remove, { transactionId: intoSavings });

		expect(await balances()).toMatchObject({ Checking: 100_000, Savings: 500_000 });
		expect(await rows(checking)).toEqual([]);
		expect(await rows(savings)).toEqual([]);
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.remove, { transactionId: fromChecking })
			)
		).toBe('NOT_FOUND');
	});

	test('giving one side a Category makes it an ordinary Transaction and deletes the other', async () => {
		const { owner, checking, fromChecking, withdrawal, balances, rows, savings } =
			await transferred();
		const readyToAssignId = (await owner.query(api.categories.functions.list, {})).readyToAssignId;
		assert(readyToAssignId !== null, 'Ready to Assign is missing.');

		await owner.mutation(api.transactions.functions.update, {
			transactionId: fromChecking,
			accountId: checking,
			...toSavings,
			expectedTransfer: { ...withdrawal, intent: 'replace' },
			categoryId: readyToAssignId
		});

		expect(await balances()).toMatchObject({ Checking: 75_000, Savings: 500_000 });
		expect(await rows(checking)).toMatchObject([{ categoryId: readyToAssignId, transfer: null }]);
		expect(await rows(savings)).toEqual([]);
	});

	test('an ordinary Transaction can become a Transfer', async () => {
		const { owner, checking, savings, balances, rows } = await budgetWithThreeAccounts();
		const id = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			...toSavings
		});

		await owner.mutation(api.transactions.functions.update, {
			transactionId: id,
			accountId: checking,
			transferAccountId: savings,
			...toSavings
		});

		expect(await balances()).toMatchObject({ Checking: 75_000, Savings: 525_000 });
		expect(await rows(savings)).toMatchObject([
			{ amount: 25_000, transfer: { accountId: checking } }
		]);
	});
});

describe('a Transfer and file imports', () => {
	const bankRow = { date: '2026-08-21', amount: 25_000, bankText: 'SAMPLE TRANSFER IN 0007' };

	async function importedIntoSavings() {
		const backend = await budgetWithThreeAccounts();
		const { owner, checking, savings } = backend;
		const fromChecking = await owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			transferAccountId: savings,
			...toSavings
		});
		expect(
			await owner.mutation(api.imports.functions.commit, {
				accountId: savings,
				source: 'csv',
				rows: [bankRow]
			})
		).toEqual({ added: 0, matched: 1, skipped: 0 });
		const [intoSavings] = await backend.rows(savings);
		assert(intoSavings !== undefined, 'The Transfer has no Savings side.');
		return { ...backend, fromChecking, intoSavings: intoSavings._id };
	}

	test('a split import cannot be offered or linked on either side of a transfer', async () => {
		const { owner, checking, savings, rows, readyToAssignId } = await budgetWithThreeAccounts();
		await owner.mutation(api.imports.functions.commit, {
			accountId: savings,
			source: 'csv',
			rows: [bankRow]
		});
		const [imported] = await rows(savings);
		assert(imported);
		const lookup = { transferAccountId: savings, date: toSavings.date, amount: toSavings.amount };
		expect(await owner.query(api.transactions.functions.transferCandidates, lookup)).toMatchObject([
			{ _id: imported._id }
		]);
		const splits = [10000, 15000].map((amount) => ({
			categoryId: readyToAssignId,
			amount,
			memo: 'Part'
		}));
		const edit = {
			transactionId: imported._id,
			accountId: savings,
			date: bankRow.date,
			amount: bankRow.amount,
			payee: '',
			memo: ''
		};
		await owner.mutation(api.transactions.functions.update, { ...edit, splits });
		expect(await owner.query(api.transactions.functions.transferCandidates, lookup)).toEqual([]);
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.create, {
					...toSavings,
					accountId: checking,
					transferAccountId: savings,
					transferTransactionId: imported._id
				})
			)
		).toBe('INVALID_INPUT');
		expect(
			await publicErrorCode(
				owner.mutation(api.transactions.functions.update, {
					...edit,
					expectedSplit: {
						accountId: savings,
						date: bankRow.date,
						memo: '',
						payee: '',
						lines: splits
					},
					transferAccountId: checking
				})
			)
		).toBe('INVALID_INPUT');
		expect(await rows(savings)).toMatchObject([{ splits }]);
		expect(await rows(checking)).toEqual([]);
	});

	test('an import Matches the other side, which stays linked and Unapproved', async () => {
		const { owner, checking, savings, balances, rows } = await importedIntoSavings();

		expect(await balances()).toMatchObject({ Checking: 75_000, Savings: 525_000 });
		expect(await rows(savings)).toMatchObject([
			{
				amount: 25_000,
				cleared: true,
				approved: false,
				transfer: { accountId: checking },
				bankRows: [{ bankText: bankRow.bankText, matched: true }]
			}
		]);
		expect(await owner.query(api.transactions.functions.unapprovedCount, {})).toBe(1);
	});

	test('editing one side approves that side only', async () => {
		const { owner, checking, savings, fromChecking, intoSavings, rows } =
			await importedIntoSavings();

		await owner.mutation(api.transactions.functions.update, {
			transactionId: fromChecking,
			expectedTransfer: { ...reviewedTransfer((await rows(checking))[0]), intent: 'keep' },
			accountId: checking,
			transferAccountId: savings,
			...toSavings,
			memo: 'Moved early'
		});
		expect(await rows(savings)).toMatchObject([
			{ memo: 'Moved early', cleared: true, approved: false, transfer: { accountId: checking } }
		]);

		await owner.mutation(api.transactions.functions.update, {
			transactionId: intoSavings,
			expectedTransfer: { ...reviewedTransfer((await rows(savings))[0]), intent: 'keep' },
			accountId: savings,
			transferAccountId: checking,
			...toSavings,
			amount: 25_000
		});
		expect(await rows(savings)).toMatchObject([{ cleared: true, approved: true }]);
		expect(await rows(checking)).toMatchObject([{ approved: true }]);
	});

	test('an imported Transaction can become one, keeping its Bank Row', async () => {
		const { owner, checking, savings, balances, rows } = await budgetWithThreeAccounts();
		const outOfChecking = { ...bankRow, amount: -25_000 };
		await owner.mutation(api.imports.functions.commit, {
			accountId: checking,
			source: 'csv',
			rows: [outOfChecking]
		});
		const [imported] = await rows(checking);
		assert(imported !== undefined, 'The import added nothing.');

		await owner.mutation(api.transactions.functions.update, {
			transactionId: imported._id,
			accountId: checking,
			transferAccountId: savings,
			date: outOfChecking.date,
			amount: outOfChecking.amount,
			payee: '',
			memo: ''
		});

		expect(await balances()).toMatchObject({ Checking: 75_000, Savings: 525_000 });
		expect(await rows(checking)).toMatchObject([
			{
				cleared: true,
				approved: true,
				transfer: { accountId: savings },
				bankRows: [{ bankText: bankRow.bankText }]
			}
		]);
		expect(await rows(savings)).toMatchObject([
			{ amount: 25_000, cleared: false, approved: true, bankRows: [] }
		]);
	});

	test('deleting it keeps the Bank Row, so importing the file again adds nothing', async () => {
		const { owner, savings, fromChecking, rows } = await importedIntoSavings();

		await owner.mutation(api.transactions.functions.remove, { transactionId: fromChecking });

		expect(
			await owner.mutation(api.imports.functions.commit, {
				accountId: savings,
				source: 'csv',
				rows: [bankRow]
			})
		).toEqual({ added: 0, matched: 0, skipped: 1 });
		expect(await rows(savings)).toEqual([]);
	});
});
