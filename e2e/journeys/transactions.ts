import { expect, type Locator, type Page } from '@playwright/test';

import { addDays, formatDate, localToday } from '../../src/lib/shared/domain/date';
import { formatCents } from '../../src/lib/shared/domain/money';
import {
	failFirstCallTo,
	holdRequestsTo,
	holdRequestTo,
	holdResponseTo,
	withholdQueryResult
} from '../heldResponse';
import { withCleanup } from '../../scripts/local/cleanup';
import {
	balanceOf,
	centerOf,
	centsIn,
	choicesOf,
	choose,
	chooseBankFile,
	expectClearOf,
	expectNothingPastTheRightEdge,
	expectOnTop,
	groupByPayee,
	openAccount,
	openAddTransaction,
	openBudget,
	openImport,
	reloadOnceSaved,
	tap,
	touchscreen,
	useATouchScreen,
	waitUntilSaved,
	optionLabels,
	type Journey
} from './journey';

function transactionSelection(page: Page) {
	const selectBoxes = page.getByRole('cell').getByRole('checkbox', { name: /^Select / });
	const picked = page.getByRole('cell').getByRole('checkbox', { name: /^Select /, checked: true });
	const rowsOf = (payee: string) => page.locator('[data-tx-id]').filter({ hasText: payee });
	const boxOf = (row: Locator) => row.getByRole('checkbox', { name: /^Select / });
	const categoryIn = (row: Locator) => row.getByRole('button', { name: /, Category of / });
	const select = page.getByRole('button', { name: 'Select', exact: true });
	const done = page.getByRole('button', { name: 'Done', exact: true });
	const bulk = page.getByRole('button', {
		name: /^Category for \d+ selected Transactions?$/
	});
	const clear = page.getByRole('button', {
		name: 'Clear selection',
		exact: true
	});
	const undo = page.getByRole('button', { name: 'Undo', exact: true });
	const bookshop = rowsOf('SAMPLE BOOKSHOP 0193');
	const hardware = rowsOf('SAMPLE HARDWARE 2208');
	const coffee = rowsOf('Sample Coffee Shop');
	return {
		selectBoxes,
		picked,
		boxOf,
		categoryIn,
		select,
		done,
		bulk,
		clear,
		undo,
		bookshop,
		hardware,
		coffee,
		between: coffee.nth(2),
		startSelecting: async () => {
			await select.click();
			await expect(done).toBeVisible();
			await expect(select).toHaveCount(0);
		},
		stopSelecting: async () => {
			await done.click();
			await expect(select).toBeFocused();
			await expect(selectBoxes).toHaveCount(0);
		}
	};
}

function receipt(page: Page, text: string) {
	return page.locator('[aria-live="polite"]').getByText(text, { exact: true });
}

const LONGER_THAN_A_MIS_TAP_MS = 260;

function noteFocusedInputs() {
	addEventListener('focusin', ({ target }) => {
		if (target instanceof HTMLInputElement)
			document.body.dataset.typedInto = target.getAttribute('aria-label') ?? 'input';
	});
}

async function rowPlaces(page: Page) {
	await page.evaluate(() => document.fonts.ready.then(() => undefined));
	return page.locator('[data-tx-id]').evaluateAll((rows) =>
		rows.map((row) => {
			const { top, height } = row.getBoundingClientRect();
			return [row.getAttribute('data-tx-id'), Math.round(top + scrollY), Math.round(height)];
		})
	);
}

export const transactions = {
	create: {
		title: 'adding a Transaction changes the Account balance',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const balance = () => centsIn(page.getByTestId('account-balance'));

			const before = await step('open Checking', async () => {
				await page.goto('/');
				await openAccount(page, 'Checking');
				return balance();
			});

			const dialog = page.getByRole('dialog', { name: 'Add Transaction' });

			await step(
				'Add Transaction on an Account opens on Amount, Enter moves to Payee and then Category, and Save without an amount says why until one is typed',
				async () => {
					await openAddTransaction(page);
					await expect(dialog.getByLabel('Amount')).toBeFocused();
					await page.keyboard.press('Enter');
					await expect(dialog.getByLabel('Payee')).toBeFocused();
					await dialog.getByLabel('Payee').pressSequentially('Smoke Test Bakery');
					await page.keyboard.press('Enter');
					await expect(dialog.getByLabel('Category or Transfer')).toBeFocused();
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					const error = dialog.getByRole('alert').filter({ hasText: /\S/ });
					await expect(error).toHaveCount(1);
					await dialog.getByLabel('Amount').fill('12.34');
					await expect(error).toHaveCount(0);
				}
			);

			await step('Escape asks before throwing the typing away, and Cancel keeps it', async () => {
				await page.keyboard.press('Escape');
				const discard = page.getByRole('alertdialog', {
					name: 'Discard changes'
				});
				await discard.getByRole('button', { name: 'Cancel' }).click();
				await expect(discard).toBeHidden();
				await expect(dialog.getByLabel('Amount')).toHaveValue('12.34');
				await expect(dialog.getByLabel('Payee')).toHaveValue('Smoke Test Bakery');
			});

			await step(
				'save the $12.34 outflow, focus returns to the actions menu, and the balance drops by it',
				async () => {
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(dialog).toBeHidden();
					await expect(page.getByRole('button', { name: 'Checking actions' })).toBeFocused();
					await expect(
						page.getByRole('button', { name: /^Smoke Test Bakery/ }).first()
					).toBeVisible();
					await expect.poll(balance).toBe(before - 1234);
				}
			);

			await step(
				'columns drop as the list narrows, so nothing scrolls sideways at the narrowest width',
				async () => {
					await page.setViewportSize({ width: 320, height: 640 });
					await expect(page.getByRole('columnheader', { name: 'Memo' })).toBeHidden();
					const fits = await page.getByRole('table').evaluate((table) => {
						const box = table.parentElement;
						return box !== null && box.scrollWidth <= box.clientWidth;
					});
					expect(fits).toBe(true);
				}
			);
		}
	},
	'late-save': {
		title: 'a save that finishes after the dialog was closed leaves the next opening alone',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const create = await holdResponseTo(page, 'transactions/functions:create');
			const slowPayee = 'Smoke Test Slow Bakery';
			const adding = page.getByRole('dialog', { name: 'Add Transaction' });
			const editing = page.getByRole('dialog', { name: 'Edit Transaction' });

			await step('save a new split, hold its response, and close the locked dialog', async () => {
				await page.goto('/');
				await openAccount(page, 'Checking');
				await openAddTransaction(page);
				await adding.getByLabel('Payee').fill(slowPayee);
				await adding.getByLabel('Amount').fill('7.00');
				await choose(adding.getByLabel('Category or Transfer'), 'Split across Categories');
				await choose(adding.getByLabel('Line 1 Category'), 'Groceries');
				await adding.getByLabel('Line 1 amount').fill('5.00');
				await choose(adding.getByLabel('Line 2 Category'), 'Gifts');
				await adding.getByLabel('Line 2 amount').fill('2.00');
				await adding.getByRole('button', { name: 'Save', exact: true }).click();
				await create.held;
				await expect(adding.getByLabel('Amount', { exact: true })).not.toBeEditable();
				await expect(adding.getByLabel('Payee')).not.toBeEditable();
				await page.keyboard.press('Escape');
				await expect(adding).toBeHidden();
			});

			await step('open another Transaction, then release the held save', async () => {
				await page
					.getByRole('button', { name: /^Sample Landlord/ })
					.first()
					.click();
				await expect(editing.getByLabel('Payee')).toHaveValue('Sample Landlord');
				await editing.getByLabel('Amount').focus();
				create.release();
			});

			await step('the save lands in the list, and the open dialog stays as it was', async () => {
				await expect(
					page.getByRole('button', { name: new RegExp(`^${slowPayee}`) }).first()
				).toBeVisible();
				await expect(editing.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
				await expect(editing).toHaveAttribute('data-state', 'open');
				await expect(editing.getByLabel('Payee')).toHaveValue('Sample Landlord');
				await expect(editing.getByLabel('Amount')).toBeFocused();
				await expect(editing.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
			});

			await step('a keyboard save locks a split until the server rejects its date', async () => {
				const split = await holdResponseTo(page, 'transactions/functions:create');
				await page.goto('/transactions');
				await openAddTransaction(page);
				const account = adding.getByRole('combobox', { name: 'Account' });
				const date = adding.getByLabel('Date');
				const category = adding.getByLabel('Line 1 Category');
				const amount = adding.getByLabel('Line 2 amount');
				await date.fill('2000-01-01');
				await adding.getByLabel('Amount').fill('7.00');
				await choose(adding.getByLabel('Category or Transfer'), 'Split across Categories');
				await choose(category, 'Groceries');
				await adding.getByLabel('Line 1 amount').fill('5.00');
				await choose(adding.getByLabel('Line 2 Category'), 'Gifts');
				await adding.getByRole('button', { name: 'Add memo to line 1' }).click();
				const memo = adding.getByLabel('Line 1 memo');
				await memo.fill('Bakery');
				await amount.fill('2.00');
				await amount.press('Control+Enter');
				await split.held;
				await page.keyboard.press('9');
				await expect(amount).toHaveValue('2.00');
				await expect(memo).not.toBeEditable();
				await expect(adding.getByRole('button', { name: 'Add line' })).toBeDisabled();
				for (const picker of [account, category]) {
					await expect(picker).toBeDisabled();
					await picker.click({ force: true });
					await expect(page.getByRole('listbox')).toBeHidden();
				}
				split.release();
				await expect(date).toHaveAccessibleDescription(/^Date: from /);
				await expect(date).toBeFocused();
				await expect(date).toHaveValue('2000-01-01');
				await expect(amount).toBeEditable();
				await expect(amount).toHaveValue('2.00');
				await expect(memo).toHaveValue('Bakery');
				await expect(category).toHaveText('Groceries');
				await date.fill(localToday());
				await amount.press('Control+Enter');
				await expect(adding).toBeHidden();
			});

			await step(
				'a plain save closes at once, lists the Transaction without controls, and leaves the next draft alone when it lands',
				async () => {
					const plain = await holdResponseTo(page, 'transactions/functions:create');
					const quickPayee = 'Smoke Test Quick Bakery';
					await page.goto('/transactions');
					await openAddTransaction(page);
					await adding.getByLabel('Amount').fill('3.00');
					await adding.getByLabel('Payee').fill(quickPayee);
					await adding.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(adding).toBeHidden();
					await plain.held;
					const listed = page.getByRole('row').filter({ hasText: quickPayee });
					await expect(listed).toHaveCount(1);
					await expect(listed).toHaveAttribute('aria-busy', 'true');
					await expect(listed.getByRole('button')).toHaveCount(0);
					await expect(listed.getByRole('checkbox')).toHaveCount(0);

					await openAddTransaction(page);
					await adding.getByLabel('Amount').fill('4.00');
					await adding.getByLabel('Payee').fill('Smoke Test Next Bakery');
					plain.release();
					await expect(listed.getByRole('checkbox')).not.toHaveCount(0);
					await expect(listed).toHaveCount(1);
					await expect(adding).toHaveAttribute('data-state', 'open');
					await expect(adding.getByLabel('Amount')).toHaveValue('4.00');
					await expect(adding.getByLabel('Payee')).toHaveValue('Smoke Test Next Bakery');
					await expect(adding.getByLabel('Payee')).toBeFocused();
					await expect(adding.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
				}
			);
		}
	},
	'refused-draft': {
		title:
			'on a phone, a Transaction refused after moving on to Budget, and a refused edit, each wait behind Review with the draft',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const create = 'transactions/functions:create';
			const update = 'transactions/functions:update';
			const calls = await failFirstCallTo(page, create, update);
			const payee = 'Smoke Test Refused Florist';
			const actions = page.getByRole('button', { name: 'Transactions actions' });
			const adding = page.getByRole('dialog', { name: 'Add Transaction' });
			const refusal = page.getByRole('alert').filter({ hasText: payee });
			const tabs = page.getByRole('navigation', {
				name: 'Sections',
				exact: true
			});

			await step('add from the actions menu, which takes focus back at once', async () => {
				await page.setViewportSize({ width: 390, height: 844 });
				await page.goto('/transactions');
				await openAddTransaction(page);
				await expect(adding.getByLabel('Amount')).toBeFocused();
				await adding.getByLabel('Amount').fill('18.25');
				await adding.getByLabel('Payee').fill(payee);
				await choose(adding.getByLabel('Category or Transfer'), 'Gifts');
				await adding.getByRole('button', { name: 'Add memo', exact: true }).click();
				await adding.getByLabel('Memo', { exact: true }).fill('Sample refused note');
				await adding.getByRole('button', { name: 'Save', exact: true }).click();
				await expect(adding).toBeHidden();
				await expect(actions).toBeFocused();
				await calls.called(create);
			});

			await step('the refusal shows on Budget and stays through a page change', async () => {
				await tabs.getByRole('link', { name: /^Budget/ }).click();
				await expect(
					page.getByRole('heading', { level: 1, name: 'Budget', exact: true })
				).toBeVisible();
				calls.failWithServerError(create);
				await expect(refusal).toHaveText(`${payee}: Save failed`);
				await expect(adding).toBeHidden();
				await tabs.getByRole('link', { name: /^Transactions/ }).click();
				await expect(page).toHaveURL(/\/transactions$/);
				await expect(refusal).toBeVisible();
				await expect(page.getByRole('row').filter({ hasText: payee })).toHaveCount(0);
			});

			await step(
				'Review brings back the whole draft, and saving it clears the refusal',
				async () => {
					const review = page.getByRole('button', {
						name: 'Review',
						exact: true
					});
					await expectOnTop(review);
					await review.click();
					await expect(adding.getByLabel('Amount')).toHaveValue('18.25');
					await expect(adding.getByLabel('Payee')).toHaveValue(payee);
					await expect(adding.getByLabel('Category or Transfer')).toHaveText('Gifts');
					await expect(adding.getByLabel('Memo', { exact: true })).toHaveValue(
						'Sample refused note'
					);
					await expect(adding.getByText('Save failed')).toBeVisible();
					await adding.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(adding).toBeHidden();
					await expect(refusal).toHaveCount(0);
					const listed = page.getByRole('row').filter({ hasText: payee });
					await expect(listed.getByRole('button', { name: /, edit Transaction on / })).toHaveCount(
						1
					);
					await expect(listed).toHaveCount(1);
					expect(calls.callsTo(create)).toBe(2);
				}
			);

			await step('a refused edit puts the row back, and Review saves the kept edit', async () => {
				const editing = page.getByRole('dialog', {
					name: 'Edit Transaction'
				});
				const landlord = page.getByRole('button', { name: /^Sample Landlord, edit/ }).first();
				const row = page.locator('[data-tx-id]').filter({ has: landlord }).first();
				await landlord.click();
				await expect(editing.getByLabel('Amount')).toHaveValue('1,450.00');
				await editing.getByLabel('Amount').fill('1451.00');
				await editing.getByRole('button', { name: 'Save', exact: true }).click();
				await expect(editing).toBeHidden();
				await calls.called(update);
				await expect(row).toContainText('−$1,451.00');
				calls.failWithServerError(update);
				await expect(row).toContainText('−$1,450.00');
				await expect(page.getByRole('alert').filter({ hasText: 'Sample Landlord' })).toHaveText(
					'Sample Landlord: Save failed'
				);
				await page.getByRole('button', { name: 'Review', exact: true }).click();
				await expect(editing.getByLabel('Amount')).toHaveValue('1451.00');
				await editing.getByRole('button', { name: 'Save', exact: true }).click();
				await expect(editing).toBeHidden();
				await expect(row).toContainText('−$1,451.00');
				await reloadOnceSaved(page);
				await expect(row).toContainText('−$1,451.00');
				expect(calls.callsTo(update)).toBe(2);
			});
		}
	},
	'add-another': {
		title:
			'Add Transaction on an Account shows that Account with Change, keeps the memo behind Add memo, and Save and add another saves once and starts a clean draft in the same Account and date',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const create = await holdResponseTo(page, 'transactions/functions:create');
			const dialog = page.getByRole('dialog', { name: 'Add Transaction' });
			const balance = () => centsIn(page.getByTestId('account-balance'));
			const saveAndAdd = dialog.getByRole('button', {
				name: 'Save and add another'
			});
			const changeAccount = dialog.getByRole('button', {
				name: 'Change Account'
			});
			const twoDaysAgo = addDays(localToday(), -2);
			const rowsOf = (payee: string) =>
				page.getByRole('table').getByRole('button', { name: new RegExp(`^${payee}, `) });

			const savingsBefore = await step(
				'note the Savings balance, then Add Transaction on Checking names Checking with Change and keeps Memo behind Add memo',
				async () => {
					await page.goto('/');
					await openAccount(page, 'Savings');
					const before = await balance();
					await openAccount(page, 'Checking');
					await openAddTransaction(page);
					await expect(dialog.getByLabel('Amount')).toBeFocused();
					await expect(dialog.getByText('Account Checking', { exact: true })).toBeVisible();
					await expect(changeAccount).toBeVisible();
					await expect(dialog.getByRole('combobox', { name: 'Account' })).toHaveCount(0);
					await expect(dialog.getByLabel('Memo', { exact: true })).toHaveCount(0);
					await expect(dialog.getByRole('button', { name: 'Add memo', exact: true })).toBeVisible();
					return before;
				}
			);

			await step(
				'clicking Save and add another twice and pressing Enter while the save is held sends one save',
				async () => {
					await dialog.getByLabel('Payee').fill('Sample E2E Kettle One');
					await dialog.getByLabel('Amount').fill('11.00');
					const category = dialog.getByLabel('Category or Transfer');
					await choose(category, 'Groceries');
					await saveAndAdd.click();
					await create.held;
					await expect(saveAndAdd).toBeDisabled();
					await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
					await saveAndAdd.click({ force: true });
					await dialog.getByLabel('Amount').press('9');
					await expect(dialog.getByLabel('Amount')).toHaveValue('11.00');
					await expect(dialog.getByLabel('Payee')).not.toBeEditable();
					await expect(dialog.getByLabel('Date')).not.toBeEditable();
					await expect(dialog.getByRole('radio', { name: 'Inflow' })).toBeDisabled();
					await expect(changeAccount).toBeDisabled();
					await expect(dialog.getByRole('button', { name: 'Add memo' })).toBeDisabled();
					await expect(dialog.getByRole('button', { name: 'Split' })).toBeDisabled();
					await expect(dialog.getByRole('checkbox', { name: /^Remember for/ })).toBeDisabled();
					await category.press('ArrowDown');
					await expect(page.getByRole('listbox')).toBeHidden();
					await dialog.getByLabel('Amount').press('Enter');
				}
			);

			await step(
				'closing during the held save and opening a new draft keeps that draft when the save lands late',
				async () => {
					await page.keyboard.press('Escape');
					await expect(dialog).toBeHidden();
					await openAddTransaction(page);
					await expect(dialog.getByText('Account Checking', { exact: true })).toBeVisible();
					await dialog.getByLabel('Payee').fill('Sample E2E Kettle Two');
					create.release();
					await expect(rowsOf('Sample E2E Kettle One')).toHaveCount(1);
					await expect(dialog.getByLabel('Payee')).toHaveValue('Sample E2E Kettle Two');
					await expect(dialog.getByLabel('Payee')).toBeFocused();
					await expect(dialog.getByLabel('Date')).toHaveValue(localToday());
					await expect(dialog.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
				}
			);

			await step(
				'Change moves the draft to Savings two days ago with a memo, and Save and add another starts a clean draft there',
				async () => {
					await changeAccount.click();
					const account = dialog.getByRole('combobox', { name: 'Account' });
					await expect(account).toBeFocused();
					await choose(account, 'Savings');
					await dialog.getByLabel('Date').fill(twoDaysAgo);
					await dialog.getByLabel('Amount').fill('21.50');
					await dialog.getByRole('button', { name: 'Add memo', exact: true }).click();
					const memo = dialog.getByLabel('Memo', { exact: true });
					await expect(memo).toBeFocused();
					await memo.fill('Sample kettle note');
					await saveAndAdd.click();
					await expect(dialog.getByLabel('Payee')).toHaveValue('');
					await expect(dialog.getByLabel('Amount')).toBeFocused();
					await expect(dialog.getByLabel('Amount')).toHaveValue('');
					await expect(dialog.getByLabel('Memo', { exact: true })).toHaveCount(0);
					await expect(dialog.getByLabel('Category or Transfer')).toHaveText('Uncategorized');
					await expect(dialog.getByText('Account Savings', { exact: true })).toBeVisible();
					await expect(dialog.getByLabel('Date')).toHaveValue(twoDaysAgo);
					await expect(
						page.getByRole('status').filter({ hasText: 'Transaction added' })
					).toHaveCount(1);
				}
			);

			await step(
				'the next one saves into Savings on the kept date, and the clean draft closes without asking',
				async () => {
					await dialog.getByLabel('Payee').fill('Sample E2E Kettle Three');
					await dialog.getByLabel('Amount').fill('4.00');
					await saveAndAdd.click();
					await expect(dialog.getByLabel('Payee')).toHaveValue('');
					await page.keyboard.press('Escape');
					await expect(page.getByRole('alertdialog')).toHaveCount(0);
					await expect(dialog).toBeHidden();
					await expect(rowsOf('Sample E2E Kettle One')).toHaveCount(1);
					await expect(rowsOf('Sample E2E Kettle Two')).toHaveCount(0);
				}
			);

			await step(
				'Savings lists each saved once on that date, its balance drops by both, and the saved memo shows when editing',
				async () => {
					await openAccount(page, 'Savings');
					const onTheKeptDate = `edit Transaction on ${formatDate(twoDaysAgo)}`;
					for (const payee of ['Sample E2E Kettle Two', 'Sample E2E Kettle Three']) {
						await expect(rowsOf(payee)).toHaveCount(1);
						await expect(rowsOf(payee)).toHaveAccessibleName(new RegExp(`${onTheKeptDate}$`));
					}
					await expect.poll(balance).toBe(savingsBefore - 2150 - 400);
					await rowsOf('Sample E2E Kettle Two').click();
					const editing = page.getByRole('dialog', {
						name: 'Edit Transaction'
					});
					await expect(editing.getByLabel('Memo', { exact: true })).toHaveValue(
						'Sample kettle note'
					);
					await expect(editing.getByRole('combobox', { name: 'Account' })).toHaveText('Savings');
					await expect(editing.getByRole('button', { name: 'Save and add another' })).toHaveCount(
						0
					);
					await page.keyboard.press('Escape');
					await expect(editing).toBeHidden();
				}
			);

			await step(
				'on All Accounts, Add Transaction still picks the Account in the form',
				async () => {
					await page.goto('/transactions');
					await openAddTransaction(page);
					await expect(dialog.getByRole('combobox', { name: 'Account' })).toBeVisible();
					await expect(changeAccount).toHaveCount(0);
					await expect(saveAndAdd).toBeVisible();
					await expect(dialog.getByRole('combobox', { name: 'Account' })).toHaveText('Checking');
					await page.keyboard.press('Escape');
					await expect(dialog).toBeHidden();
				}
			);

			await step(
				'All Accounts filtered to Savings starts there, and Change can save to Checking instead',
				async () => {
					const filters = page.getByRole('button', { name: /^Filters\b/ });
					if ((await filters.getAttribute('aria-expanded')) !== 'true') await filters.click();
					await choose(page.getByLabel('Account', { exact: true }), 'Savings');
					await openAddTransaction(page);
					await expect(dialog.getByText('Account Savings', { exact: true })).toBeVisible();
					await expect(dialog.getByLabel('Amount')).toBeFocused();
					await changeAccount.click();
					await choose(dialog.getByLabel('Account'), 'Checking');
					await dialog.getByLabel('Payee').fill('Sample Filtered Override');
					await dialog.getByLabel('Amount').fill('5.00');
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(dialog).toBeHidden();
					await expect(rowsOf('Sample Filtered Override')).toHaveCount(0);
					await openAccount(page, 'Checking');
					await expect(rowsOf('Sample Filtered Override')).toBeVisible();
				}
			);
		}
	},
	categorize: {
		title:
			'a Category or Transfer is searched for and saved from its row, by keyboard and on a 320 px phone, survives reload, and approves the row',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const categoryOf = (payee: string) =>
				page.getByRole('button', { name: new RegExp(`Category of ${payee} on `) }).first();
			const approved = (payee: string) =>
				page.getByRole('button', {
					name: new RegExp(`^${payee}, edit Transaction`)
				});
			const listbox = page.getByRole('listbox');
			const options = () => optionLabels(listbox);
			const groceriesOnBudget = async () => {
				await openBudget(page);
				const row = page.getByRole('row').filter({
					has: page.getByRole('button', { name: 'Groceries', exact: true })
				});
				return centsIn(row.getByRole('cell').nth(3));
			};
			let groceriesBefore = 0;

			await step(
				'typing on an Unapproved row’s Category opens a search that finds Groceries, and Enter saves and approves it, moving to the next Unapproved row',
				async () => {
					groceriesBefore = await groceriesOnBudget();
					await page.goto('/transactions');
					const category = categoryOf('SAMPLE HARDWARE 2208');
					await expect(category).toHaveAccessibleName(/^Uncategorized, /);
					const waiting = await page
						.getByRole('row')
						.filter({ has: page.getByRole('button', { name: /, Unapproved/ }) })
						.locator('[data-category]')
						.evaluateAll((pickers) =>
							pickers
								.filter((picker) => picker.checkVisibility())
								.map((picker) => picker.getAttribute('data-category'))
						);
					const at = waiting.indexOf(await category.getAttribute('data-category'));
					const next = waiting[at + 1] ?? waiting[at - 1];
					expect(next).toBeTruthy();
					await category.focus();
					await page.keyboard.type('groc');
					await expect(page.getByRole('combobox', { name: 'Search Categories' })).toHaveValue(
						'groc'
					);
					await expect.poll(options).toEqual(['Groceries']);
					await page.keyboard.press('Enter');
					await expect(listbox).toBeHidden();
					await expect(category).toHaveAccessibleName(/^Groceries, /);
					await expect(approved('SAMPLE HARDWARE 2208')).toBeVisible();
					await expect(page.locator(':focus')).toHaveAttribute('data-category', String(next));
				}
			);

			await step(
				'after reload the row keeps Groceries and stays Approved, and the open Category shows what the Budget has left in Groceries',
				async () => {
					await reloadOnceSaved(page);
					const category = categoryOf('SAMPLE HARDWARE 2208');
					await expect(category).toHaveAccessibleName(/^Groceries, /);
					await expect(approved('SAMPLE HARDWARE 2208')).toBeVisible();
					await category.click();
					const groceries = listbox.getByRole('option', {
						name: 'Groceries',
						exact: true
					});
					const left = await balanceOf(groceries);
					expect(left).toBeLessThan(groceriesBefore);
					await expect(groceries).toContainText(formatCents(left));
					await page.keyboard.press('Escape');
					expect(await groceriesOnBudget()).toBe(left);
				}
			);

			await step(
				'with only Uncategorized shown, a row keeps its place with its new Category until reload',
				async () => {
					await page.goto('/transactions?category=uncategorized');
					const rows = page.locator('[data-tx-id]');
					const idsShown = () =>
						rows.evaluateAll((all) => all.map((row) => row.getAttribute('data-tx-id')));
					await expect(rows.first()).toBeVisible();
					const before = await idsShown();
					const id = String(before[0]);
					const category = page.getByRole('button').and(page.locator(`[data-category="${id}"]`));
					await choose(category, 'Gifts');
					await expect(category).toHaveAccessibleName(/^Gifts, /);
					await waitUntilSaved(page);
					expect(await idsShown()).toEqual(before);
					await expect(category).toHaveAccessibleName(/^Gifts, /);
					await reloadOnceSaved(page);
					await expect(page.locator(`[data-tx-id="${id}"]`)).toHaveCount(0);
				}
			);

			await step(
				'a Checking outflow offers Ready to Assign with the Categories and its Transfers in their own section, and Transfer: Card pays the card',
				async () => {
					const cardBalance = await (async () => {
						await openAccount(page, 'Card');
						return centsIn(page.getByTestId('account-balance'));
					})();
					await openAccount(page, 'Checking');
					const id = await categoryOf('Sample Landlord').getAttribute('data-category');
					const category = page
						.getByRole('button')
						.and(page.locator(`[data-category="${String(id)}"]`));
					await category.click();
					const all = await options();
					expect(all.slice(0, 2)).toEqual(['Uncategorized', 'Ready to Assign']);
					await expect(
						listbox.getByRole('group', { name: 'Transfer', exact: true }).getByRole('option')
					).toHaveText(['Transfer: Savings', 'Transfer: Card']);
					await page.keyboard.type('card');
					await expect.poll(options).toEqual(['Transfer: Card']);
					await page.keyboard.press('Enter');
					await expect(category).toHaveAccessibleName(/^To Card, /);
					await openAccount(page, 'Card');
					await expect(
						page.getByRole('button', { name: /^From Checking, Category of / }).first()
					).toBeVisible();
					await expect
						.poll(() => centsIn(page.getByTestId('account-balance')))
						.toBeGreaterThan(cardBalance);
				}
			);

			await step(
				'on a 320 px phone the Category opens on top of the tab bar, fits the screen, and saves a search',
				async () => {
					await page.setViewportSize({ width: 320, height: 640 });
					await page.goto('/transactions');
					const id = await categoryOf('Sample Coffee Shop').getAttribute('data-category');
					const category = page
						.getByRole('button')
						.and(page.locator(`[data-category="${String(id)}"]`));
					await category.scrollIntoViewIfNeeded();
					await expectClearOf(
						category,
						page.getByRole('navigation', { name: 'Sections', exact: true })
					);
					await category.click();
					await expectOnTop(listbox.getByRole('option').first());
					await expectOnTop(page.getByRole('checkbox', { name: /^Remember for / }));
					await expectNothingPastTheRightEdge(page);
					await page.getByRole('combobox', { name: 'Search Categories' }).fill('coff');
					await listbox.getByRole('option', { name: 'Coffee', exact: true }).click();
					await expect(category).toHaveAccessibleName(/^Coffee, /);
					await expect(
						page
							.getByRole('row')
							.filter({ has: category })
							.getByRole('button', {
								name: /^Sample Coffee Shop, edit Transaction/
							})
					).toBeVisible();
				}
			);
		}
	},
	'categorize-late': {
		title:
			'a Category picked while the row’s earlier pick is still saving, or still looking for a Transfer to link, wins, and the earlier pick finishing late does not put it back',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const categorize = await holdResponseTo(page, 'transactions/functions:categorize');
			const category = page
				.getByRole('button', { name: /Category of Sample Utility Co on / })
				.first();

			await step('pick Coffee for a Checking row and hold its save', async () => {
				await page.goto('/');
				await openAccount(page, 'Checking');
				await choose(category, 'Coffee');
				await categorize.held;
				await expect(category).toHaveAccessibleName(/^Saving, /);
				await expect(category).toHaveText('Coffee');
			});

			await step(
				'pick Dining Out, then let the Coffee save land: the row still shows Dining Out',
				async () => {
					await choose(category, 'Dining Out');
					await expect(category).toHaveText('Dining Out');
					categorize.landEarliest();
					await expect(category).toHaveAccessibleName(/^Saving, /);
					await expect(category).toHaveText('Dining Out');
				}
			);

			await step('let the Dining Out save land, and it is kept after reload', async () => {
				categorize.release();
				await expect(category).toHaveAccessibleName(/^Dining Out, /);
				await reloadOnceSaved(page);
				await expect(category).toHaveAccessibleName(/^Dining Out, /);
			});

			const lookup = await withholdQueryResult(page, 'transactions/functions:transferCandidates');

			const imported = await step(
				'reload so searches for a Transfer to link are held, then on an imported row pick Transfer: Savings and, while its search is held, Groceries, which saves',
				async () => {
					await reloadOnceSaved(page);
					const id = await page
						.getByRole('button', {
							name: /Category of SAMPLE PET SUPPLY 0311 on /
						})
						.first()
						.getAttribute('data-category');
					const picker = page
						.getByRole('button')
						.and(page.locator(`[data-category="${String(id)}"]`));
					await choose(picker, 'Transfer: Savings');
					await expect(picker).toHaveAccessibleName(/^Saving, /);
					await choose(picker, 'Groceries');
					await expect(picker).toHaveAccessibleName(/^Groceries, /);
					return picker;
				}
			);

			await step(
				'the search lands with nothing to link, a later save on another row lands, and the imported row keeps Groceries after reload',
				async () => {
					lookup.release();
					await lookup.dropped;
					await choose(category, 'Coffee');
					await expect(category).toHaveAccessibleName(/^Coffee, /);
					await expect(imported).toHaveAccessibleName(/^Groceries, /);
					await reloadOnceSaved(page);
					await expect(imported).toHaveAccessibleName(/^Groceries, /);
				}
			);
			await step('a refused Category or Cleared change restores the original row', async () => {
				const failed = await failFirstCallTo(
					page,
					'transactions/functions:categorize',
					'transactions/functions:setCleared'
				);
				await page.goto('/transactions');
				const picker = page.getByRole('button', {
					name: /Category of SAMPLE BOOKSHOP 0193 on /
				});
				const cleared = page.getByRole('checkbox', {
					name: /^Cleared: SAMPLE BOOKSHOP 0193,/
				});
				await expect(picker).toHaveText('Uncategorized');
				await choose(picker, 'Coffee');
				await failed.called('transactions/functions:categorize');
				await expect(picker).toHaveText('Coffee');
				failed.failWithServerError('transactions/functions:categorize');
				await expect(picker).toHaveText('Uncategorized');
				await expect(
					page.getByRole('button', {
						name: /^Approve SAMPLE BOOKSHOP 0193,/
					})
				).toBeEnabled();
				failed.failNext('transactions/functions:categorize');
				await choose(picker, 'Coffee');
				await failed.called('transactions/functions:categorize');
				await page.getByRole('searchbox', { name: 'Search' }).fill('HARDWARE');
				await expect(picker).toHaveCount(0);
				failed.failWithServerError('transactions/functions:categorize');
				await expect(page.getByRole('alert')).toHaveText(
					'SAMPLE BOOKSHOP 0193: Category change failed'
				);
				await page.getByRole('button', { name: 'Clear search and filters' }).click();
				await expect(picker).toHaveText('Uncategorized');
				await expect(cleared).toBeChecked();
				await cleared.click();
				await failed.called('transactions/functions:setCleared');
				await expect(cleared).not.toBeChecked();
				await expect(cleared).toBeDisabled();
				failed.failWithServerError('transactions/functions:setCleared');
				await expect(cleared).toBeChecked();
				await expect(page.getByRole('alert')).toHaveText('Cleared change failed');
				await cleared.click();
				await expect(
					page.getByRole('status').filter({ hasText: 'Uncleared SAMPLE BOOKSHOP 0193' })
				).toBeVisible();
				await reloadOnceSaved(page);
				await expect(cleared).not.toBeChecked();
			});
		}
	},
	'approve-all-undo': {
		title:
			'Unapproved Transactions come first, each row says its status, and Approve all or Approve shown can be undone',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const held = await holdResponseTo(page, 'transactions/functions:approve');
			const approveAll = page.getByRole('button', {
				name: /^Approve (all )?\d/
			});
			const waitingRows = page.getByRole('button', {
				name: /, Unapproved, edit Transaction on /
			});
			const rowStatuses = () =>
				page
					.getByRole('row')
					.filter({
						has: page.getByRole('button', { name: /edit Transaction on/ })
					})
					.evaluateAll((rows) =>
						rows.map((row) => /\b(Unapproved|Approved)\b/.exec(row.textContent)?.[1] ?? '')
					);
			const unapprovedRows = () =>
				waitingRows.evaluateAll((rows) =>
					rows.map((row) => row.getAttribute('aria-label') ?? '').sort()
				);

			const label = await step(
				'every row says Unapproved or Approved, with the Unapproved ones first',
				async () => {
					await page.goto('/transactions');
					await expect
						.poll(async () => new Set(await rowStatuses()))
						.toEqual(new Set(['Unapproved', 'Approved']));
					const statuses = await rowStatuses();
					expect(statuses).toEqual(statuses.toSorted().toReversed());
					return approveAll.textContent();
				}
			);
			const total = Number(/\d+/.exec(label ?? '')?.[0]);
			const { select, selectBoxes, startSelecting } = transactionSelection(page);
			const allUnapproved = async () => {
				await expect.poll(async () => (await unapprovedRows()).length).toBe(total);
				return unapprovedRows();
			};

			const rowOf = (payee: string) =>
				page.getByRole('row').filter({
					has: page.getByRole('button', {
						name: new RegExp(`^${payee}, .*edit Transaction on`)
					})
				});
			const approvedBookshop = page.getByRole('button', {
				name: /^SAMPLE BOOKSHOP 0193, edit Transaction on/
			});

			await step(
				"a row's Approve shows at once without moving any row, offers Undo only once saved, and Undo puts it back and focuses its Approve again",
				async () => {
					const rowApprove = page.getByRole('button', {
						name: /^Approve SAMPLE BOOKSHOP 0193,/
					});
					await expect(rowApprove).toBeVisible();
					const places = await rowPlaces(page);
					await rowApprove.click();
					await held.held;
					await expect(rowApprove).toHaveCount(0);
					await expect(page.getByRole('button', { name: /^Approving / })).toHaveCount(0);
					await expect(approvedBookshop).toBeEnabled();
					await expect(rowOf('SAMPLE BOOKSHOP 0193')).toContainText('Approved');
					expect(await rowPlaces(page)).toEqual(places);
					await expect(approveAll).toHaveText(label ?? '');
					await expect(approveAll).toBeDisabled();
					await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeHidden();
					const searchbox = page.getByRole('searchbox', { name: 'Search' });
					await searchbox.focus();
					held.release();
					await expect(receipt(page, 'Approved SAMPLE BOOKSHOP 0193')).toBeVisible();
					await expect(searchbox).toBeFocused();
					await expect(rowApprove).toHaveCount(0);
					expect(await rowPlaces(page)).toEqual(places);
					await page.getByRole('button', { name: 'Undo', exact: true }).click();
					await expect(rowApprove).toBeFocused();
					await expect(approveAll).toHaveText(label ?? '');
				}
			);

			await step(
				'a refused row approval permits unrelated work, guards a repeated key press, puts the row back to Unapproved, and leaves the newer Undo available',
				async () => {
					const refusal = await failFirstCallTo(
						page,
						'transactions/functions:approve',
						'transactions/functions:unapprove'
					);
					await reloadOnceSaved(page);
					const bookshop = page.getByRole('button', {
						name: /^Approve SAMPLE BOOKSHOP 0193,/
					});
					const hardware = page.getByRole('button', {
						name: /^Approve SAMPLE HARDWARE 2208,/
					});
					await bookshop.focus();
					await page.keyboard.press('Enter');
					await page.keyboard.press('Enter');
					await refusal.called('transactions/functions:approve');
					await expect(bookshop).toHaveCount(0);
					await expect(approvedBookshop).toBeVisible();
					await expect(hardware).toBeEnabled();
					await hardware.click();
					await expect(receipt(page, 'Approved SAMPLE HARDWARE 2208')).toBeVisible();
					await expect(approvedBookshop).toBeVisible();
					await expect(approveAll).toHaveText(`Approve all ${String(total - 1)}`);
					const transactionsLink = (unapproved: number) =>
						page.getByRole('link', {
							name: `Transactions 3 bank changes ${String(unapproved)} Unapproved`,
							exact: true
						});
					await expect(transactionsLink(total - 1)).toBeVisible();
					const searchbox = page.getByRole('searchbox', { name: 'Search' });
					await searchbox.focus();
					refusal.failWithServerError('transactions/functions:approve');
					await expect(bookshop).toBeEnabled();
					await expect(approvedBookshop).toHaveCount(0);
					await expect(searchbox).toBeFocused();
					await expect(page.getByRole('alert')).toHaveText('Approve failed: SAMPLE BOOKSHOP 0193');
					await expect(receipt(page, 'Approved SAMPLE HARDWARE 2208')).toBeVisible();
					refusal.failNext('transactions/functions:approve');
					await bookshop.click();
					await refusal.called('transactions/functions:approve');
					refusal.failWithServerError('transactions/functions:approve');
					await expect(bookshop).toBeEnabled();
					await expect(page.getByRole('alert')).toHaveText('Approve failed: SAMPLE BOOKSHOP 0193');
					await expect(receipt(page, 'Approved SAMPLE HARDWARE 2208')).toBeVisible();
					const undo = page.getByRole('button', { name: 'Undo', exact: true });
					await undo.click();
					await refusal.called('transactions/functions:unapprove');
					const unrelatedCategory = page
						.getByRole('button', { name: /Category of Sample Utility Co on / })
						.first();
					await choose(unrelatedCategory, 'Coffee');
					await expect(unrelatedCategory).toHaveAccessibleName(/^Coffee, /);
					refusal.failWithServerError('transactions/functions:unapprove');
					await expect(page.getByRole('alert')).toHaveText('Undo failed');
					await expect(transactionsLink(total - 1)).toBeVisible();
					await expect(undo).toBeVisible();
					await undo.click();
					await expect(hardware).toBeVisible();
					await expect(approveAll).toHaveText(label ?? '');
					await expect(transactionsLink(total)).toBeVisible();
				}
			);

			await step(
				'a search approves only the Unapproved rows it shows and leaves the rest Unapproved; its Undo hides while the filters differ and puts them back once the search returns',
				async () => {
					const outside = (await allUnapproved()).find((name) => !name.includes('BOOKSHOP'));
					if (outside === undefined) throw new Error('every Unapproved row is a bookshop');
					await page.getByRole('searchbox', { name: 'Search' }).fill('BOOKSHOP');
					const shown = page.getByRole('button', {
						name: /^Approve \d+ shown$/
					});
					const counted = Number(/\d+/.exec((await shown.textContent()) ?? '')?.[0]);
					await expect(
						page.getByRole('button', {
							name: /^SAMPLE BOOKSHOP.*, Unapproved/
						})
					).toHaveCount(counted);
					await shown.click();
					await expect(
						receipt(page, `Approved ${String(counted)} Transaction${counted === 1 ? '' : 's'}`)
					).toBeVisible();
					await expect(
						page.getByRole('button', { name: 'Approve shown', exact: true })
					).toHaveAttribute('aria-disabled', 'true');
					const undo = page.getByRole('button', { name: 'Undo', exact: true });
					await page.getByRole('button', { name: 'Clear search and filters' }).click();
					await expect(page.getByRole('button', { name: outside, exact: true })).toBeVisible();
					await expect(undo).toHaveCount(0);
					await page.getByRole('searchbox', { name: 'Search' }).fill('BOOKSHOP');
					await undo.click();
					await expect(shown).toHaveText(`Approve ${String(counted)} shown`);
					await page.getByRole('button', { name: 'Clear search and filters' }).click();
					await expect(approveAll).toHaveText(label ?? '');
				}
			);

			const waiting = await step(
				'Approve all shows Approving…, blocks overlapping row Approve by pointer and keyboard, and offers Undo',
				async () => {
					const heldBulk = await holdResponseTo(page, 'transactions/functions:approveAll');
					await reloadOnceSaved(page);
					const before = await allUnapproved();
					const bookshopApprove = page.getByRole('button', {
						name: /^Approve SAMPLE BOOKSHOP 0193,/
					});
					await approveAll.click();
					await heldBulk.held;
					const bulkPending = page.getByRole('button', {
						name: 'Approving…',
						exact: true
					});
					await expect(bulkPending).toBeVisible();
					await expect(bulkPending).toBeDisabled();
					await expect(bookshopApprove).toBeDisabled();
					await bookshopApprove.focus();
					await bookshopApprove.press('Enter');
					await bookshopApprove.click({ force: true });
					await expect(
						page.getByRole('button', {
							name: /^Approving SAMPLE BOOKSHOP 0193,/
						})
					).toHaveCount(0);
					heldBulk.release();
					await expect(
						receipt(page, `Approved ${String(total)} Transaction${total === 1 ? '' : 's'}`)
					).toBeVisible();
					await expect(waitingRows).toHaveCount(0);
					return before;
				}
			);

			await step(
				'Undo puts exactly those back to Unapproved, after reload too, and keyboard Approve all focuses Undo',
				async () => {
					const undo = page.getByRole('button', { name: 'Undo', exact: true });
					await undo.click();
					await expect(approveAll).toHaveText(label ?? '');
					await expect.poll(unapprovedRows).toEqual(waiting);
					await expect(waitingRows.first()).toBeVisible();
					await expect(undo).toHaveCount(0);
					await reloadOnceSaved(page);
					await expect(approveAll).toHaveText(label ?? '');
					await expect.poll(unapprovedRows).toEqual(waiting);
					await expect(approveAll).toBeEnabled();
					await approveAll.focus();
					await expect(approveAll).toBeFocused();
					await page.keyboard.press('Enter');
					await expect(
						receipt(page, `Approved ${String(total)} Transaction${total === 1 ? '' : 's'}`)
					).toBeVisible();
					await expect(undo).toBeFocused();
					await page.keyboard.press('Enter');
					await expect(approveAll).toHaveText(label ?? '');
					await expect.poll(unapprovedRows).toEqual(waiting);
				}
			);

			await step(
				'with rows selected, the button approves only the selected Unapproved ones, and Undo puts them back',
				async () => {
					const [first, , third] = waiting;
					if (first === undefined || third === undefined)
						throw new Error('fewer than three Unapproved rows');
					const selectBox = (name: string) =>
						page.getByRole('checkbox', {
							name: `Select ${name.replace(', Unapproved, edit Transaction on', ',')}`,
							exact: true
						});
					await expect(selectBoxes).toHaveCount(0);
					await startSelecting();
					await selectBox(first).check();
					await selectBox(third).check();
					await page
						.getByRole('checkbox', { name: /^Select Sample Coffee Shop,/ })
						.last()
						.check();
					const selected = page.getByRole('button', {
						name: 'Approve 2 selected',
						exact: true
					});
					await selected.click();
					await expect(receipt(page, 'Approved 2 Transactions')).toBeVisible();
					await expect(select).toBeVisible();
					await expect(page.getByRole('checkbox', { name: /^Select / })).toHaveCount(0);
					await expect
						.poll(unapprovedRows)
						.toEqual(waiting.filter((name) => name !== first && name !== third));
					await page.getByRole('button', { name: 'Undo', exact: true }).click();
					await expect.poll(unapprovedRows).toEqual(waiting);
					await expect(approveAll).toHaveText(label ?? '');
					await reloadOnceSaved(page);
					await expect.poll(unapprovedRows).toEqual(waiting);
					await expect(approveAll).toHaveText(label ?? '');
				}
			);
		}
	},
	'approve-in-place': {
		title:
			'on a filtered list an approved row keeps its place at every width, opens its editor, and leaves once the view changes',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const { startSelecting, stopSelecting } = transactionSelection(page);
			const waitingRows = page.getByRole('button', {
				name: /, Unapproved, edit Transaction on /
			});
			const approvedBookshop = page.getByRole('button', {
				name: /^SAMPLE BOOKSHOP 0193, edit Transaction on/
			});

			await step(
				'with only Unapproved shown, an approved row stays in place, opens its editor, and leaves once the view is grouped',
				async () => {
					await page.goto('/transactions?status=unapproved');
					const bookshop = page.getByRole('button', {
						name: /^Approve SAMPLE BOOKSHOP 0193,/
					});
					await expect(waitingRows).not.toHaveCount(0);
					const total = await waitingRows.count();
					const undo = page.getByRole('button', { name: 'Undo', exact: true });
					const approveInPlace = async () => {
						const places = await rowPlaces(page);
						await bookshop.click();
						await expect(receipt(page, 'Approved SAMPLE BOOKSHOP 0193')).toBeVisible();
						await expect(waitingRows).toHaveCount(total - 1);
						expect(await rowPlaces(page), `at ${String(page.viewportSize()?.width)} px`).toEqual(
							places
						);
					};
					for (const width of [390, 600, 800]) {
						await page.setViewportSize({ width, height: 800 });
						await approveInPlace();
						await undo.click();
						await expect(bookshop).toBeFocused();
						await expect(waitingRows).toHaveCount(total);
					}
					await page.setViewportSize({ width: 1280, height: 800 });
					await approveInPlace();
					await startSelecting();
					await expect(
						page.getByRole('checkbox', {
							name: /^Select SAMPLE BOOKSHOP 0193,/
						})
					).toBeDisabled();
					await stopSelecting();
					await approvedBookshop.click();
					const editing = page.getByRole('dialog', {
						name: 'Edit Transaction'
					});
					await expect(editing.getByLabel('Payee')).toHaveValue('SAMPLE BOOKSHOP 0193');
					await page.keyboard.press('Escape');
					await expect(editing).toBeHidden();
					await expect(approvedBookshop).toBeVisible();
					await groupByPayee(page, true);
					await expect(approvedBookshop).toHaveCount(0);
					await groupByPayee(page, false);
					await expect(waitingRows).toHaveCount(total - 1);
					await expect(approvedBookshop).toHaveCount(0);
					await undo.click();
					await expect(bookshop).toBeFocused();
					await expect(waitingRows).toHaveCount(total);
				}
			);
		}
	},
	'approve-late': {
		title: 'Late approvals and Undo respect filter changes and newer work',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const late = await holdResponseTo(page, 'transactions/functions:approve');
			await page.goto('/transactions');
			const approveAll = page.getByRole('button', { name: /^Approve all \d/ });
			const total = Number(/\d+/.exec((await approveAll.textContent()) ?? '')?.[0]);

			const lateUndo = await step(
				'a late approval saves after the filters change without moving focus or offering a late Undo',
				async () => {
					const bookshop = page.getByRole('button', {
						name: /^Approve SAMPLE BOOKSHOP 0193,/
					});
					await bookshop.click();
					await late.held;
					const searchbox = page.getByRole('searchbox', { name: 'Search' });
					await searchbox.fill('HARDWARE');
					await expect(page.getByRole('button', { name: /^Approve .*shown$/ })).toBeVisible();
					late.release();
					await expect(page.getByRole('button', { name: /edit Transaction on/ })).toHaveCount(1);
					await expect(searchbox).toBeFocused();
					await page.getByRole('button', { name: 'Clear search and filters' }).click();
					await expect(
						page.getByRole('button', {
							name: /^SAMPLE BOOKSHOP 0193, edit Transaction on/
						})
					).toBeVisible();
					await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeHidden();
					await expect(approveAll).toHaveText(`Approve all ${String(total - 1)}`);
					const undo = await holdResponseTo(page, 'transactions/functions:unapprove');
					await reloadOnceSaved(page);
					await expect(
						page.getByRole('button', {
							name: /^SAMPLE BOOKSHOP 0193, edit Transaction on/
						})
					).toBeVisible();
					await expect(approveAll).toHaveText(`Approve all ${String(total - 1)}`);
					return undo;
				}
			);

			await step(
				'a late Undo after the filters change puts the row back without stealing focus or showing a stale Undo status',
				async () => {
					const hardware = page.getByRole('button', {
						name: /^Approve SAMPLE HARDWARE 2208,/
					});
					await hardware.click();
					await expect(receipt(page, 'Approved SAMPLE HARDWARE 2208')).toBeVisible();
					await page.getByRole('button', { name: 'Undo', exact: true }).click();
					await lateUndo.held;
					const searchbox = page.getByRole('searchbox', { name: 'Search' });
					await searchbox.fill('BOOKSHOP');
					lateUndo.release();
					await expect(page.getByRole('button', { name: /edit Transaction on/ })).toHaveCount(1);
					await expect(searchbox).toBeFocused();
					await expect(page.getByText(/→ Unapproved/)).toHaveCount(0);
					await page.getByRole('button', { name: 'Clear search and filters' }).click();
					await expect(hardware).toBeVisible();
					await expect(page.getByText(/→ Unapproved/)).toHaveCount(0);
					await expect(approveAll).toHaveText(`Approve all ${String(total - 1)}`);
				}
			);

			await step(
				'a failed Undo never invites a wrong retry when another approval supersedes or retires it',
				async () => {
					const refusal = await failFirstCallTo(
						page,
						'transactions/functions:approve',
						'transactions/functions:unapprove',
						'transactions/functions:approveMany',
						'transactions/functions:undoCategorizeMany'
					);
					await reloadOnceSaved(page);
					const hardware = page.getByRole('button', {
						name: /^Approve SAMPLE HARDWARE 2208,/
					});
					const petSupply = page.getByRole('button', {
						name: /^Approve SAMPLE PET SUPPLY 0311,/
					});
					const undo = page.getByRole('button', { name: 'Undo', exact: true });
					await hardware.click();
					await refusal.called('transactions/functions:approve');
					refusal.forward('transactions/functions:approve');
					await expect(receipt(page, 'Approved SAMPLE HARDWARE 2208')).toBeVisible();
					refusal.failNext('transactions/functions:approve');
					await petSupply.click();
					await refusal.called('transactions/functions:approve');
					await undo.click();
					await refusal.called('transactions/functions:unapprove');
					refusal.forward('transactions/functions:approve');
					await expect(receipt(page, 'Approved SAMPLE PET SUPPLY 0311')).toBeVisible();
					refusal.failWithServerError('transactions/functions:unapprove');
					await expect(page.getByRole('alert')).toHaveText('Undo failed');
					await expect(receipt(page, 'Approved SAMPLE PET SUPPLY 0311')).toBeVisible();
					await undo.click();
					await expect(petSupply).toBeVisible();
					await expect(hardware).toHaveCount(0);
					await reloadOnceSaved(page);
					await expect(petSupply).toBeVisible();
					await expect(hardware).toHaveCount(0);

					const petBox = page.getByRole('checkbox', {
						name: /^Select SAMPLE PET SUPPLY 0311,/
					});
					const petCategory = page
						.getByRole('button', {
							name: /Category of SAMPLE PET SUPPLY 0311 on /
						})
						.first();
					const { clear, startSelecting, stopSelecting } = transactionSelection(page);
					await startSelecting();
					await petBox.check();
					await choose(
						page.getByRole('button', {
							name: 'Category for 1 selected Transaction',
							exact: true
						}),
						'Groceries'
					);
					await expect(receipt(page, '1 Transaction → Groceries')).toBeVisible();
					await startSelecting();
					await petBox.check();
					await page.getByRole('button', { name: 'Approve 1 selected', exact: true }).click();
					await refusal.called('transactions/functions:approveMany');
					await clear.click();
					await stopSelecting();
					await undo.click();
					await refusal.called('transactions/functions:undoCategorizeMany');
					refusal.forward('transactions/functions:approveMany');
					await expect(petSupply).toHaveCount(0);
					refusal.failWithServerError('transactions/functions:undoCategorizeMany');
					await waitUntilSaved(page);
					await expect(undo).toHaveCount(0);
					await expect(page.getByRole('alert')).toHaveText('');
					await reloadOnceSaved(page);
					await expect(petSupply).toHaveCount(0);
					await expect(petCategory).toHaveAccessibleName(/^Groceries, /);
				}
			);
		}
	},
	'select-categorize': {
		title:
			'Transactions picked one by one, across Payees and within one, take a Category, and approval only when asked; Undo puts back what changed and a search keeps only the checked rows it shows',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const {
				selectBoxes,
				picked,
				boxOf,
				categoryIn,
				select,
				bulk,
				clear,
				undo,
				bookshop,
				hardware,
				coffee,
				between,
				startSelecting
			} = transactionSelection(page);
			const chosen = [bookshop, coffee.nth(1), coffee.nth(3)] as const;
			const categoryNames = (rows: readonly Locator[]) =>
				Promise.all(
					rows.map(async (row) => {
						const name = await categoryIn(row).getAttribute('aria-label');
						return (name ?? '').split(', Category of ')[0] ?? '';
					})
				);

			const before = await step(
				'pick the Unapproved bookshop and two Coffee Shop rows that are not next to each other',
				async () => {
					await page.goto('/transactions');
					await expect(
						page.getByRole('button', {
							name: /^SAMPLE BOOKSHOP 0193, Unapproved/
						})
					).toBeVisible();
					const categories = {
						chosen: await categoryNames(chosen),
						between: await categoryNames([between])
					};
					await expect(selectBoxes).toHaveCount(0);
					await startSelecting();
					await expect(categoryIn(bookshop)).toHaveCount(0);
					await expect(page.getByRole('button', { name: /^Approve SAMPLE / })).toHaveCount(0);
					await boxOf(chosen[0]).check();
					for (const row of chosen.slice(1)) await row.click();
					await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
					await expect(picked).toHaveCount(3);
					for (const row of chosen) await expect(row).toHaveAttribute('data-state', 'selected');
					await expect(boxOf(between)).not.toBeChecked();
					await expect(
						page.getByRole('button', {
							name: 'Approve 1 selected',
							exact: true
						})
					).toBeVisible();
					await expect(bulk).toHaveAccessibleName('Category for 3 selected Transactions');
					return categories;
				}
			);

			await step(
				'the bulk picker offers Categories but no Transfer, and a search keeps the checked rows it shows, even one checked as the search was typed, and unselects the rest, saying so',
				async () => {
					const offered = await choicesOf(bulk);
					expect(offered).toContain('Dining Out');
					expect(offered.filter((name) => name.startsWith('Transfer'))).toEqual([]);
					const search = page.getByRole('searchbox', { name: 'Search' });
					const namesOf = (boxes: Locator) =>
						boxes.evaluateAll((all) => all.map((box) => box.getAttribute('aria-label')).sort());
					const coffees = [coffee.nth(1), between, coffee.nth(3)].map(boxOf);
					const kept = (
						await Promise.all(coffees.map((box) => box.getAttribute('aria-label')))
					).sort();
					const checkedBeforeTheSearchApplies = [
						await boxOf(between).elementHandle(),
						await boxOf(hardware).elementHandle()
					];
					await search.evaluate((input: HTMLInputElement, boxes) => {
						input.value = 'Coffee';
						input.dispatchEvent(new Event('input', { bubbles: true }));
						for (const box of boxes) box.dispatchEvent(new MouseEvent('click', { bubbles: true }));
					}, checkedBeforeTheSearchApplies);
					await expect(bookshop).toHaveCount(0);
					await expect.poll(() => namesOf(picked)).toEqual(kept);
					await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
					const note = 'Unselected: 2 Transactions not shown';
					await expect(page.getByRole('listitem').filter({ hasText: note })).toBeVisible();
					await expect(page.getByRole('status').filter({ hasText: note })).toHaveCount(1);
					await search.fill('');
					await expect(bookshop).toBeVisible();
					await expect(boxOf(bookshop)).not.toBeChecked();
					await expect(boxOf(hardware)).not.toBeChecked();
					await expect.poll(() => namesOf(picked)).toEqual(kept);
					await expect(page.getByRole('listitem').filter({ hasText: note })).toHaveCount(0);
					await clear.click();
					await expect(picked).toHaveCount(0);
					await expect(bulk).toBeDisabled();
					await page.keyboard.press('Escape');
					await expect(select).toBeFocused();
					await expect(selectBoxes).toHaveCount(0);
					await expect(bulk).toHaveCount(0);
				}
			);

			await step(
				'pick them again and give them Dining Out: only they change, the bookshop stays Unapproved, and Undo takes focus',
				async () => {
					await startSelecting();
					for (const row of chosen) await boxOf(row).check();
					await choose(bulk, 'Dining Out');
					await expect(receipt(page, '3 Transactions → Dining Out')).toBeVisible();
					await expect(undo).toBeFocused();
					await expect(selectBoxes).toHaveCount(0);
					expect(await categoryNames(chosen)).toEqual(['Dining Out', 'Dining Out', 'Dining Out']);
					expect(await categoryNames([between])).toEqual(before.between);
					await expect(
						page.getByRole('button', {
							name: /^SAMPLE BOOKSHOP 0193, Unapproved/
						})
					).toBeVisible();
				}
			);

			await step('Undo puts each row’s own Category back', async () => {
				await undo.click();
				await expect(receipt(page, '3 Transactions restored')).toBeVisible();
				await expect.poll(() => categoryNames(chosen)).toEqual(before.chosen);
				await expect(categoryIn(bookshop)).toBeFocused();
			});

			await step(
				'with Approve them too, the bookshop and hardware rows become Groceries and approved, and Undo makes them Unapproved and Uncategorized again',
				async () => {
					const approveAll = page.getByRole('button', {
						name: /^Approve all \d/
					});
					const waiting = await approveAll.textContent();
					const ids = await Promise.all(
						[bookshop, hardware].map((row) => categoryIn(row).getAttribute('data-category'))
					);
					const category = (id: string | null) =>
						page.getByRole('button').and(page.locator(`[data-category="${String(id)}"]`));
					await startSelecting();
					await boxOf(bookshop).check();
					await boxOf(hardware).check();
					await bulk.click();
					const approveToo = page.getByRole('checkbox', {
						name: 'Approve them too',
						exact: true
					});
					await approveToo.check();
					await page.getByRole('option', { name: 'Groceries', exact: true }).click();
					await expect(receipt(page, '2 Transactions → Groceries, approved')).toBeVisible();
					for (const id of ids) await expect(category(id)).toHaveAccessibleName(/^Groceries, /);
					await expect(
						page.getByRole('button', {
							name: /^SAMPLE (BOOKSHOP 0193|HARDWARE 2208), Unapproved/
						})
					).toHaveCount(0);
					await undo.click();
					for (const id of ids) await expect(category(id)).toHaveAccessibleName(/^Uncategorized, /);
					await expect(approveAll).toHaveText(waiting ?? '');
					await reloadOnceSaved(page);
					for (const id of ids) await expect(category(id)).toHaveAccessibleName(/^Uncategorized, /);
					await expect(
						page.getByRole('button', {
							name: /^SAMPLE (BOOKSHOP 0193|HARDWARE 2208), Unapproved/
						})
					).toHaveCount(2);
					await expect(approveAll).toHaveText(waiting ?? '');
				}
			);
		}
	},
	'select-categorize-late': {
		title:
			'Pending edits respect a newer Undo, Transfers keep their Categories, and a later change retires the Undo it touches',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const {
				selectBoxes,
				picked,
				boxOf,
				categoryIn,
				bulk,
				undo,
				bookshop,
				hardware,
				startSelecting,
				stopSelecting
			} = transactionSelection(page);
			const expectNothingPicked = async () => {
				await startSelecting();
				await expect(selectBoxes).not.toHaveCount(0);
				await expect(picked).toHaveCount(0);
				await stopSelecting();
			};

			await step(
				'while bulk Categorize is held, the checked row disables Approve and Edit while an unrelated row approves, then release clears selection without overwriting the newer Undo',
				async () => {
					const saving = await holdRequestTo(page, 'transactions/functions:categorizeMany');
					await page.goto('/transactions');
					const bookshopApprove = page.getByRole('button', {
						name: /^Approve SAMPLE BOOKSHOP 0193,/
					});
					const bookshopEdit = page.getByRole('button', {
						name: /^SAMPLE BOOKSHOP 0193, Unapproved, edit/
					});
					const petSupplyApprove = page.getByRole('button', {
						name: /^Approve SAMPLE PET SUPPLY 0311,/
					});
					await expect(bookshopApprove).toBeVisible();
					await startSelecting();
					await boxOf(bookshop).check();
					await choose(bulk, 'Dining Out');
					await saving.held;
					await stopSelecting();
					await expect(bookshopApprove).toBeDisabled();
					await expect(bookshopEdit).toBeDisabled();
					await expect(petSupplyApprove).toBeEnabled();
					await petSupplyApprove.click();
					await expect(petSupplyApprove).toHaveCount(0);
					await expect(
						page.getByRole('status').filter({ hasText: 'Approved SAMPLE PET SUPPLY 0311' })
					).toHaveCount(1);
					saving.release();
					await expect(
						page.getByRole('status').filter({ hasText: '1 Transaction → Dining Out' })
					).toHaveCount(1);
					await expectNothingPicked();
					await expect(categoryIn(bookshop)).toHaveAccessibleName(/^Dining Out, /);
					await expect(receipt(page, 'Approved SAMPLE PET SUPPLY 0311')).toBeVisible();
					await undo.click();
					await expect(petSupplyApprove).toBeVisible();
					await expect(categoryIn(bookshop)).toHaveAccessibleName(/^Dining Out, /);

					const both = await holdRequestsTo(
						page,
						'transactions/functions:categorizeMany',
						'transactions/functions:approve'
					);
					await reloadOnceSaved(page);
					await startSelecting();
					await boxOf(bookshop).check();
					await choose(bulk, 'Groceries');
					await both.held('transactions/functions:categorizeMany');
					await stopSelecting();
					await petSupplyApprove.click();
					await both.held('transactions/functions:approve');
					both.release('transactions/functions:categorizeMany');
					await expectNothingPicked();
					await expect(categoryIn(bookshop)).toHaveAccessibleName(/^Groceries, /);
					await expect(receipt(page, '1 Transaction → Groceries')).toBeVisible();
					await choose(categoryIn(bookshop), 'Coffee');
					await expect(categoryIn(bookshop)).toHaveAccessibleName(/^Coffee, /);
					await expect(undo).toHaveCount(0);
					both.release('transactions/functions:approve');
					await expect(petSupplyApprove).toHaveCount(0);
					await expect(receipt(page, 'Approved SAMPLE PET SUPPLY 0311')).toBeVisible();
					await undo.click();
					await expect(petSupplyApprove).toBeVisible();
					await expect(categoryIn(bookshop)).toHaveAccessibleName(/^Coffee, /);
					await reloadOnceSaved(page);
					await expect(petSupplyApprove).toBeVisible();
					await expect(categoryIn(bookshop)).toHaveAccessibleName(/^Coffee, /);
				}
			);

			await step(
				'a Transfer picked with an ordinary row keeps its Category while the ordinary row takes the new one',
				async () => {
					const transferEdit = page.getByRole('button', { name: /^Transfer, .*edit / }).first();
					await expect(async () => {
						if ((await transferEdit.count()) === 0)
							await page.getByRole('button', { name: 'Show more' }).click();
						await expect(transferEdit).toBeVisible({ timeout: 1_000 });
					}).toPass();
					const id = await transferEdit.getAttribute('data-edit');
					const transfer = page.locator(`[data-tx-id="${String(id)}"]`);
					const transferCategory = await categoryIn(transfer).getAttribute('aria-label');
					await startSelecting();
					await boxOf(transfer).check();
					await boxOf(hardware).check();
					await expect(page.getByText('Category unchanged: 1 Transfer')).toBeVisible();
					await expect(bulk).toHaveAccessibleName('Category for 1 selected Transaction');
					await choose(bulk, 'Groceries');
					await expect(receipt(page, '1 Transaction → Groceries')).toBeVisible();
					await expect(categoryIn(hardware)).toHaveAccessibleName(/^Groceries, /);
					await expect(categoryIn(transfer)).toHaveAccessibleName(transferCategory ?? '');
				}
			);

			await step(
				'changing a row that action left alone keeps its Undo, and picking the Category an Unapproved row it touched already has approves that row and retires the Undo',
				async () => {
					await expect(undo).toBeVisible();
					await choose(categoryIn(bookshop), 'Dining Out');
					await expect(categoryIn(bookshop)).toHaveAccessibleName(/^Dining Out, /);
					await expect(undo).toBeVisible();
					const unapprovedHardware = page.getByRole('button', {
						name: /^SAMPLE HARDWARE 2208, Unapproved/
					});
					await expect(unapprovedHardware).toBeVisible();
					await choose(categoryIn(hardware), 'Groceries');
					await expect(unapprovedHardware).toHaveCount(0);
					await expect(categoryIn(hardware)).toHaveAccessibleName(/^Groceries, /);
					await expect(undo).toHaveCount(0);
				}
			);
		}
	},
	'select-categorize-mobile': {
		title:
			'a late bulk save respects a later selection, Splits keep their Categories, and the picker works at 320 px',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const {
				selectBoxes,
				picked,
				boxOf,
				done,
				bulk,
				clear,
				undo,
				bookshop,
				coffee,
				between,
				startSelecting,
				stopSelecting
			} = transactionSelection(page);
			const tabBar = page.getByRole('navigation', {
				name: 'Sections',
				exact: true
			});

			await step(
				'a bulk save that lands after its selection was cleared and another row checked leaves that row checked and focused, and offers no Undo',
				async () => {
					const saving = await holdResponseTo(page, 'transactions/functions:categorizeMany');
					await page.goto('/transactions');
					await startSelecting();
					await boxOf(bookshop).check();
					await choose(bulk, 'Groceries');
					await saving.held;
					await expect(bulk).toContainText('Saving…');
					await clear.click();
					await boxOf(between).focus();
					await page.keyboard.press('Space');
					await expect(boxOf(between)).toBeChecked();
					saving.release();
					await expect(bookshop).toContainText('Groceries');
					await expect(bulk).not.toContainText('Saving…');
					await expect(boxOf(between)).toBeChecked();
					await expect(boxOf(between)).toBeFocused();
					await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
					await clear.click();
					await expect(picked).toHaveCount(0);
					await stopSelecting();
					await expect(undo).toHaveCount(0);
				}
			);

			await step(
				'a Split in the selection is named as keeping its Category, and with nothing else picked there is nothing to categorize',
				async () => {
					await page.getByRole('searchbox', { name: 'Search' }).fill('Warehouse');
					await expect(bookshop).toHaveCount(0);
					await startSelecting();
					await page.getByRole('checkbox', { name: /^Select Sample Warehouse Club,/ }).check();
					await expect(page.getByText('Category unchanged: 1 Split')).toBeVisible();
					await expect(bulk).toHaveAccessibleName('Category for 0 selected Transactions');
					await expect(bulk).toBeDisabled();
					await clear.click();
					await expect(picked).toHaveCount(0);
					await expect(done).toBeFocused();
				}
			);

			const selectAll = page.getByRole('checkbox', {
				name: /^Select all \d+ shown$/
			});
			await step(
				'at 320 px a tap that starts while the Approved rows load cannot select them when they arrive',
				async () => {
					await page.setViewportSize({ width: 320, height: 640 });
					const list = await withholdQueryResult(page, 'transactions/functions:list');
					await reloadOnceSaved(page);
					await list.received(0);
					list.releaseOne(0);
					await expect(
						page.getByRole('button', {
							name: /^Sample Warehouse Club, .*edit /
						})
					).toBeVisible();
					await page.getByRole('button', { name: 'Clear search and filters' }).click();
					await list.received(1);
					list.releaseOne(1);
					await list.received(2);
					await startSelecting();
					await expect(selectBoxes.first()).toBeVisible();
					await expect(selectAll).toHaveAccessibleName('Select all 4 shown');
					await expect(selectAll).toBeDisabled();
					await boxOf(coffee.first()).check();
					await expect(bulk).toBeDisabled();
					await expect(
						page.getByRole('button', {
							name: 'Approve 1 selected',
							exact: true
						})
					).toBeDisabled();
					await boxOf(coffee.first()).uncheck();
					const stopTouch = await useATouchScreen(page);
					const screen = await touchscreen(page);
					await withCleanup(
						async () => {
							await selectAll.scrollIntoViewIfNeeded();
							const { x, y } = await centerOf(selectAll);
							await screen.touch('touchStart', [{ id: 1, x, y }]);
							list.release();
							await expect(selectAll).toHaveAccessibleName('Select all 54 shown');
							await screen.touch('touchEnd', []);
							await expect(picked).toHaveCount(0);
							await tap(page, selectAll);
							await expect(picked).toHaveCount(54);
							await selectAll.uncheck();
						},
						async () => {
							await screen.detach();
							await stopTouch();
						}
					);
				}
			);

			await step(
				'at 320 px the selection bar takes the place of the tab bar, stays on top while scrolling, and its picker saves',
				async () => {
					await expect(selectBoxes).toHaveCount(54);
					await selectAll.scrollIntoViewIfNeeded();
					await expect(tabBar).toBeHidden();
					await expectOnTop(selectAll);
					const shown = await selectBoxes.count();
					await selectAll.check();
					await expect(picked).toHaveCount(shown);
					await boxOf(coffee.nth(1)).uncheck();
					await expect(selectAll).toHaveAttribute('aria-checked', 'mixed');
					await selectAll.focus();
					await page.keyboard.press('Space');
					await expect(picked).toHaveCount(shown);
					await page.keyboard.press('Space');
					await expect(picked).toHaveCount(0);
					await expect(selectAll).not.toBeChecked();
					await boxOf(coffee.nth(1)).check();
					await boxOf(coffee.nth(3)).check();
					const bar = page.locator('[data-selection-bar="docked"]');
					await selectBoxes.nth(30).focus();
					await expectOnTop(bulk);
					await expectOnTop(done);
					const { height } = page.viewportSize() ?? { height: 0 };
					const docked = await bar.boundingBox();
					expect((docked?.y ?? 0) + (docked?.height ?? 0)).toBe(height);
					await selectBoxes.nth(10).focus();
					await expectClearOf(selectBoxes.nth(10), bar);
					await expectNothingPastTheRightEdge(page);
					await bulk.click();
					const listbox = page.getByRole('listbox');
					await expectOnTop(listbox.getByRole('option').first());
					await expectOnTop(page.getByRole('checkbox', { name: 'Approve them too' }));
					await expectNothingPastTheRightEdge(page);
					await page.getByRole('combobox', { name: 'Search Categories' }).fill('dini');
					await listbox.getByRole('option', { name: 'Dining Out', exact: true }).click();
					await expect(receipt(page, '2 Transactions → Dining Out')).toBeVisible();
					await expect(bar).toHaveCount(0);
					await expect(tabBar).toBeVisible();
					await expectClearOf(undo, tabBar);
					await expectNothingPastTheRightEdge(page);
				}
			);
		}
	},
	triage: {
		title:
			'Categorize goes through the uncategorized Transactions one card at a time by touch and by keyboard, keeps a Payee together, brings a refused row back with its reason, and saves each pick',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const sheet = page.getByRole('dialog', { name: 'Categorize', exact: true });
			const editing = page.getByRole('dialog', { name: 'Edit Transaction' });
			const open = (left: number) =>
				page.getByRole('button', { name: `Categorize ${String(left)}`, exact: true });
			const option = (name: string) => sheet.getByRole('option', { name, exact: true });
			const suggestion = (name: string) =>
				sheet.getByRole('button', { name: `Categorize as ${name}`, exact: true });
			const button = (name: string) => sheet.getByRole('button', { name, exact: true });
			const search = sheet.getByRole('combobox', { name: 'Search Categories and Transfers' });
			const alert = sheet.getByRole('alert');
			const finished = (text: string) => page.getByRole('status').filter({ hasText: text });
			const expectCard = async (payee: string, amount: string, left: number) => {
				await expect(sheet.getByTestId('triage-payee')).toHaveText(payee);
				await expect(sheet.getByText(amount, { exact: true })).toBeVisible();
				await expect(sheet.getByText(`${String(left)} left`, { exact: true })).toBeVisible();
				await page.waitForTimeout(LONGER_THAN_A_MIS_TAP_MS);
			};
			const swipe = async (across: number, down: number) => {
				const { x, y } = await centerOf(sheet.getByTestId('triage-payee'));
				const screen = await touchscreen(page);
				await withCleanup(
					async () => {
						await screen.touch('touchStart', [{ id: 1, x, y }]);
						await screen.touch('touchMove', [{ id: 1, x: x + across / 2, y: y + down / 2 }]);
						await screen.touch('touchMove', [{ id: 1, x: x + across, y: y + down }]);
						await screen.touch('touchEnd', []);
					},
					() => screen.detach()
				);
			};

			await step(
				'opened on a desktop before the Transactions load, the sheet holds focus, and Search takes it when the first card arrives',
				async () => {
					await page.setViewportSize({ width: 1280, height: 800 });
					const list = await withholdQueryResult(page, 'transactions/functions:list');
					await page.goto('/transactions');
					await open(12).click();
					await expect(sheet.getByRole('status')).toHaveText('Loading…');
					await expect(sheet.locator(':focus')).toHaveCount(1);
					list.release();
					await expect(search).toBeFocused();
					await page.keyboard.type('util');
					await expect(search).toHaveValue('util');
					await expectCard('SAMPLE BOOKSHOP 0193', '−$12.40', 12);
					await button('Close').click();
					await expect(open(12)).toBeFocused();
				}
			);

			const categorize = 'transactions/functions:categorize';
			const calls = await failFirstCallTo(page, categorize);
			await page.setViewportSize({ width: 390, height: 844 });
			await page.goto('/transactions');
			const stopTouch = await useATouchScreen(page);
			await withCleanup(
				async () => {
					await step(
						'by touch at 390 px, categorize several rows: a Payee’s other rows come next with the last pick one tap away, and Search never takes focus',
						async () => {
							await page.evaluate(noteFocusedInputs);
							await tap(page, open(12));
							await expectCard('SAMPLE BOOKSHOP 0193', '−$12.40', 12);
							await expect(button('Back')).toBeDisabled();
							for (const control of ['Close', 'Split', 'Skip']) {
								await expectOnTop(button(control));
								const box = await button(control).boundingBox();
								expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
							}
							await expectNothingPastTheRightEdge(page);
							await tap(page, option('Groceries'));
							await calls.called(categorize);
							await expectCard('SAMPLE HARDWARE 2208', '−$31.75', 11);
							calls.forward(categorize);
							await tap(page, button('Skip'));
							await expectCard('Sample Coffee Shop', '−$4.50', 10);
							await expect(suggestion('Coffee')).toBeVisible();
							await tap(page, option('Dining Out'));
							for (const [index, amount] of ['−$6.14', '−$6.10', '−$6.28'].entries()) {
								await expectCard('Sample Coffee Shop', amount, 9 - index);
								await tap(page, suggestion('Dining Out'));
							}
							await expectCard('SAMPLE PET SUPPLY 0311', '−$19.02', 6);
							await expect(sheet.locator('[data-slot="command"]')).toBeFocused();
							expect(await page.evaluate(() => document.body.dataset.typedInto)).toBeUndefined();
						}
					);

					await step(
						'a second tap on the same spot right after a pick leaves the next card alone',
						async () => {
							await option('Gifts').evaluate(async (gifts: HTMLElement) => {
								const { x, y, width, height } = gifts.getBoundingClientRect();
								gifts.click();
								await new Promise(requestAnimationFrame);
								await new Promise(requestAnimationFrame);
								const under = document.elementFromPoint(x + width / 2, y + height / 2);
								under?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
							});
							await expectCard('Sample Noodle Bar', '−$35.82', 5);
						}
					);

					await step(
						'a save refused after moving on leaves the current card, says so at once, and brings the refused row next with its reason',
						async () => {
							const refusal = 'Sample Noodle Bar: Category change failed';
							calls.failNext(categorize);
							await tap(page, option('Coffee'));
							await calls.called(categorize);
							await expectCard('Sample Noodle Bar', '−$32.56', 4);
							await expect(suggestion('Coffee')).toBeVisible();
							calls.failWithServerError(categorize);
							await expect(alert).toHaveText(refusal);
							await expectCard('Sample Noodle Bar', '−$32.56', 5);
							await tap(page, option('Dining Out'));
							await expectCard('Sample Noodle Bar', '−$35.82', 4);
							await expect(alert).toHaveText(refusal);
							await tap(page, suggestion('Dining Out'));
							await expectCard('SAMPLE STREAMING 4410', '−$9.91', 3);
							await expect(alert).toHaveCount(0);
						}
					);

					await step(
						'a sideways swipe skips but a downward one does not, and Back returns to the skipped card for a new pick',
						async () => {
							await swipe(-40, 90);
							await expectCard('SAMPLE STREAMING 4410', '−$9.91', 3);
							await swipe(-120, 10);
							await expectCard('SAMPLE GARDEN CENTER 7720', '−$40.00', 2);
							await tap(page, button('Back'));
							await expectCard('SAMPLE STREAMING 4410', '−$9.91', 2);
							await tap(page, option('Utilities'));
							await expectCard('SAMPLE GARDEN CENTER 7720', '−$40.00', 2);
							await tap(page, button('Close'));
							await expect(sheet).toBeHidden();
							await expect(finished('9 Transactions categorized')).toHaveCount(1);
							await expect(open(3)).toBeFocused();
						}
					);

					await step(
						'Split hands the card to the editor: cancelling returns to the same card, and saving moves to the next',
						async () => {
							await tap(page, open(3));
							await expectCard('SAMPLE HARDWARE 2208', '−$31.75', 3);
							await tap(page, button('Split'));
							await expect(editing).toBeVisible();
							await expect(sheet).toBeHidden();
							await page.keyboard.press('Escape');
							const discard = page.getByRole('alertdialog', { name: 'Discard changes' });
							await discard.getByRole('button', { name: 'Discard' }).click();
							await expect(editing).toBeHidden();
							await expectCard('SAMPLE HARDWARE 2208', '−$31.75', 3);
							await tap(page, button('Split'));
							await choose(editing.getByLabel('Line 1 Category'), 'Groceries');
							await editing.getByLabel('Line 1 amount').fill('20.00');
							await choose(editing.getByLabel('Line 2 Category'), 'Gifts');
							await editing.getByLabel('Line 2 amount').fill('11.75');
							await editing.getByRole('button', { name: 'Save & approve', exact: true }).click();
							await expect(editing).toBeHidden();
							await expectCard('SAMPLE GARDEN CENTER 7720', '−$40.00', 2);
							await tap(page, button('Close'));
							await expect(finished('1 Transaction categorized')).toHaveCount(1);
						}
					);
				},
				async () => {
					await stopTouch();
				}
			);

			await step(
				'by keyboard on a desktop, typing and Enter pick, a held Enter changes one row, and a save landing keeps what is being typed',
				async () => {
					await page.setViewportSize({ width: 1280, height: 800 });
					await reloadOnceSaved(page);
					calls.failNext(categorize);
					await open(2).click();
					await expectCard('SAMPLE GARDEN CENTER 7720', '−$40.00', 2);
					await expect(search).toBeFocused();
					await page.keyboard.type('util');
					await page.keyboard.down('Enter');
					await expectCard('SAMPLE GYM 5521', '−$12.00', 1);
					await page.keyboard.down('Enter');
					await page.keyboard.down('Enter');
					await page.keyboard.up('Enter');
					await expectCard('SAMPLE GYM 5521', '−$12.00', 1);
					await expect(search).toBeFocused();
					await expect(search).toHaveValue('');
					await calls.called(categorize);
					await page.keyboard.type('gif');
					calls.forward(categorize);
					await waitUntilSaved(page);
					await expect(search).toHaveValue('gif');
					await page.keyboard.press('Enter');
					await expect(sheet).toBeHidden();
					await expect(finished('2 Transactions categorized')).toHaveCount(1);
					await expect(page.getByRole('button', { name: /^Categorize( \d+)?$/ })).toHaveCount(0);
				}
			);

			await step('after reload every row keeps the Category it was given', async () => {
				await reloadOnceSaved(page);
				for (const [payee, amount, category] of [
					['SAMPLE BOOKSHOP 0193', '−$12.40', 'Groceries'],
					['SAMPLE HARDWARE 2208', '−$31.75', 'Split'],
					['Sample Coffee Shop', '−$4.50', 'Dining Out'],
					['Sample Coffee Shop', '−$6.14', 'Dining Out'],
					['Sample Coffee Shop', '−$6.10', 'Dining Out'],
					['Sample Coffee Shop', '−$6.28', 'Dining Out'],
					['SAMPLE PET SUPPLY 0311', '−$19.02', 'Gifts'],
					['Sample Noodle Bar', '−$35.82', 'Dining Out'],
					['Sample Noodle Bar', '−$32.56', 'Dining Out'],
					['SAMPLE STREAMING 4410', '−$9.91', 'Utilities'],
					['SAMPLE GARDEN CENTER 7720', '−$40.00', 'Utilities'],
					['SAMPLE GYM 5521', '−$12.00', 'Gifts']
				] as const) {
					const row = page
						.locator('[data-tx-id]')
						.filter({ hasText: payee })
						.filter({ hasText: amount });
					await expect(row).toHaveCount(1);
					await expect(row).toContainText(category);
				}
			});
		}
	},
	'payee-groups': {
		title:
			'grouped by Payee, a mixed-purpose Payee’s shown rows are picked at once, some are left out, and the same selection gives each part its own Category',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const warehouse = 'SAMPLE WAREHOUSE 7701';
			const lookalike = 'SAMPLE WAREHOUSE 7702';
			const today = localToday();
			const shownDate = (date: string) =>
				formatDate(date, date.slice(0, 4) === today.slice(0, 4) ? 'day' : 'long');
			const visits = [
				{ date: today, amount: '61.20' },
				{ date: addDays(today, -1), amount: '18.45' },
				{ date: addDays(today, -2), amount: '92.10' },
				{ date: addDays(today, -3), amount: '24.99' }
			];
			const csvDate = (date: string) => {
				const [year, month, day] = date.split('-');
				return `${month ?? ''}/${day ?? ''}/${year ?? ''}`;
			};
			const bankRow = (payee: string, date: string, amount: string) =>
				`0000,${payee},${csvDate(date)},Debit,${amount},100.00`;
			const importIntoSavings = async (name: string, rows: string[]) => {
				await openImport(page);
				const dialog = page.getByRole('dialog', { name: 'Import a bank file' });
				await chooseBankFile(
					page,
					name,
					[
						'Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance',
						...rows
					].join('\n')
				);
				await expect(dialog.getByRole('status')).toHaveText(
					new RegExp(`^${String(rows.length)} new, 0 matched`)
				);
				await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
				await expect(dialog).toBeHidden();
			};

			const { clear, done, startSelecting, stopSelecting } = transactionSelection(page);
			const groupBox = (payee: string, count: number) =>
				page.getByRole('checkbox', {
					name: `Select the ${String(count)} Unapproved shown from ${payee}`,
					exact: true
				});
			const groupOf = (payee: string) =>
				page.getByRole('rowgroup').filter({
					has: page.getByRole('rowheader', {
						name: new RegExp(`^${payee}\\s*\\d+ Unapproved shown$`)
					})
				});
			const rowBoxes = (payee: string) =>
				groupOf(payee).getByRole('checkbox', {
					name: new RegExp(`^Select ${payee}, `)
				});
			const rowsOf = (payee: string) => groupOf(payee).locator('[data-tx-id]');
			const categoryOf = (row: Locator) =>
				row
					.getByRole('button', { name: /, Category of / })
					.getAttribute('aria-label')
					.then((name) => (name ?? '').split(', Category of ')[0]);
			const categoriesOf = (rows: Locator) =>
				rows.all().then((all) => Promise.all(all.map(categoryOf)));
			const bulk = page.getByRole('button', {
				name: /^Category for \d+ selected Transactions?$/
			});
			const selectedCount = page.getByText(/^\d+ selected$/);

			await step(
				`import four ${warehouse} rows and one ${lookalike} row into Savings`,
				async () => {
					await page.goto('/');
					await openAccount(page, 'Savings');
					await importIntoSavings('savings.csv', [
						...visits.map(({ date, amount }) => bankRow(warehouse, date, amount)),
						bankRow(lookalike, addDays(today, -1), '7.77')
					]);
				}
			);

			await step(
				'Group by Payee heads each Payee once, keeps the lookalike Payee apart, and lists each visit by its date and amount',
				async () => {
					await groupByPayee(page, true);
					await expect(page).toHaveURL(/[?&]group=payee/);
					await expect(groupOf(warehouse).getByRole('rowheader')).toHaveText(
						new RegExp(`^${warehouse}\\s*4 Unapproved shown$`)
					);
					await expect(rowsOf(warehouse)).toHaveCount(4);
					await expect(rowsOf(lookalike)).toHaveCount(1);
					const visitRows = groupOf(warehouse).getByRole('button', {
						name: /edit Transaction on/
					});
					await expect(visitRows).toHaveText(visits.map(({ date }) => shownDate(date)));
					for (const { amount } of visits)
						await expect(
							groupOf(warehouse).getByRole('cell', {
								name: `−$${amount}`,
								exact: true
							})
						).toBeVisible();
				}
			);

			const before = await categoriesOf(rowsOf(warehouse));
			await step(
				'the Payee’s box picks its four shown rows; two left out leave it mixed, and a row of another Payee joins',
				async () => {
					await startSelecting();
					await groupBox(warehouse, 4).check();
					await expect(selectedCount).toHaveText('4 selected');
					await expect(rowBoxes(lookalike)).not.toBeChecked();
					await rowBoxes(warehouse).nth(1).uncheck();
					await rowBoxes(warehouse).nth(3).uncheck();
					await expect(groupBox(warehouse, 4)).toHaveAttribute('aria-checked', 'mixed');
					await expect(selectedCount).toHaveText('2 selected');
					await rowBoxes(lookalike).check();
					await expect(selectedCount).toHaveText('3 selected');
				}
			);

			await step(
				'Groceries goes to those three only; the two left out keep their Category',
				async () => {
					await choose(bulk, 'Groceries');
					await expect(receipt(page, '3 Transactions → Groceries')).toBeVisible();
					await expect
						.poll(() => categoriesOf(rowsOf(warehouse)))
						.toEqual(['Groceries', before[1], 'Groceries', before[3]]);
					expect(await categoriesOf(rowsOf(lookalike))).toEqual(['Groceries']);
				}
			);

			await step(
				'the Payee’s box again, less the Groceries rows, gives the other two Gifts and approves them',
				async () => {
					await startSelecting();
					await groupBox(warehouse, 4).check();
					await rowBoxes(warehouse).nth(0).uncheck();
					await rowBoxes(warehouse).nth(2).uncheck();
					await expect(selectedCount).toHaveText('2 selected');
					await bulk.click();
					await page.getByRole('checkbox', { name: 'Approve them too', exact: true }).check();
					await page.getByRole('option', { name: 'Gifts', exact: true }).click();
					await expect(receipt(page, '2 Transactions → Gifts, approved')).toBeVisible();
					await expect(groupOf(warehouse).getByRole('rowheader')).toHaveText(
						new RegExp(`^${warehouse}\\s*2 Unapproved shown$`)
					);
					await expect(
						groupOf(warehouse).getByRole('button', {
							name: /edit Transaction on/
						})
					).toHaveText([visits[0], visits[2]].map((visit) => shownDate(visit?.date ?? '')));
				}
			);

			await step(
				'grouping survives a reload and keeps a selection when turned off, and every row keeps its own Payee',
				async () => {
					await reloadOnceSaved(page);
					await startSelecting();
					await rowBoxes(lookalike).check();
					await groupByPayee(page, false);
					await expect(page).not.toHaveURL(/[?&]group=/);
					await expect(
						page.getByRole('rowheader', { name: new RegExp(`^${warehouse}`) })
					).toHaveCount(0);
					await expect(selectedCount).toHaveText('1 selected');
					await expect(
						page.getByRole('checkbox', {
							name: new RegExp(`^Select ${lookalike}, `)
						})
					).toBeChecked();
					await clear.click();
					await stopSelecting();
					await expect(
						page.getByRole('button', {
							name: new RegExp(`^${warehouse}, Unapproved, edit`)
						})
					).toHaveCount(2);
				}
			);

			for (const width of [320, 390]) {
				await step(
					`at ${String(width)} px a group heads its rows with the whole Payee name, and nothing reaches past the right edge`,
					async () => {
						await page.setViewportSize({ width, height: 740 });
						await page.getByRole('button', { name: 'Savings actions' }).click();
						const group = page.getByRole('menuitemcheckbox', {
							name: 'Group by Payee'
						});
						if (await group.isChecked()) await page.keyboard.press('Escape');
						else await group.click();
						const heading = groupOf(warehouse).getByRole('rowheader');
						await heading.scrollIntoViewIfNeeded();
						await expect(heading).toHaveText(new RegExp(`^${warehouse}\\s*2 Unapproved shown$`));
						const lines = await heading
							.getByText(warehouse, { exact: true })
							.evaluate((name) => name.getClientRects().length);
						expect(lines).toBe(1);
						await expectNothingPastTheRightEdge(page);
						await startSelecting();
						await groupBox(warehouse, 2).check();
						await expect(selectedCount).toHaveText('2 selected');
						await expect(
							page.getByRole('navigation', { name: 'Sections', exact: true })
						).toBeHidden();
						await expectClearOf(
							groupBox(warehouse, 2),
							page.locator('[data-selection-bar="docked"]')
						);
						await expectOnTop(done);
						await expectNothingPastTheRightEdge(page);
						await clear.click();
						await stopSelecting();
					}
				);
			}

			const older = 'SAMPLE ARCADE 3301';
			const newer = 'SAMPLE ZOO 9902';
			await step(
				`past the first page, Show more lands on the first new row as shown: ${older}, though it is older than the new ${newer} rows`,
				async () => {
					await page.setViewportSize({ width: 1280, height: 800 });
					await importIntoSavings('more.csv', [
						...Array.from({ length: 50 }, (_, index) =>
							bankRow(newer, addDays(today, -4 - (index % 10)), (index + 1).toFixed(2))
						),
						bankRow(older, addDays(today, -20), '3.30')
					]);
					await reloadOnceSaved(page);
					await expect(rowsOf(newer)).not.toHaveCount(0);
					await expect(rowsOf(older)).toHaveCount(0);
					await startSelecting();
					const selectAll = page.getByRole('checkbox', {
						name: /^Select all \d+ shown$/
					});
					await expect(selectAll).toHaveAccessibleName('Select all 50 shown');
					await selectAll.check();
					await expect(selectedCount).toHaveText('50 selected');
					await page.getByRole('button', { name: 'Show more', exact: true }).click();
					await expect(rowBoxes(older)).toBeFocused();
					await expect(rowBoxes(older)).not.toBeChecked();
					await expect(selectedCount).toHaveText('50 selected');
					await expect(selectAll).toHaveAttribute('aria-checked', 'mixed');
					await selectAll.check();
					await expect(rowBoxes(older)).toBeChecked();
					await selectAll.uncheck();
					await expect(selectedCount).toHaveText('0 selected');
					await stopSelecting();
				}
			);

			await step(
				`Undo puts focus on the first restored row as shown, ${older} before the newer ${newer}, after a Category change and after an approval`,
				async () => {
					const undo = page.getByRole('button', { name: 'Undo', exact: true });
					const pickBoth = async () => {
						await startSelecting();
						await rowBoxes(newer).first().check();
						await rowBoxes(older).check();
						await expect(selectedCount).toHaveText('2 selected');
					};
					await pickBoth();
					await choose(bulk, 'Gifts');
					await expect(receipt(page, '2 Transactions → Gifts')).toBeVisible();
					await undo.click();
					await expect(
						groupOf(older).getByRole('button', { name: /, Category of / })
					).toBeFocused();
					await pickBoth();
					await page.getByRole('button', { name: 'Approve 2 selected', exact: true }).click();
					await expect(receipt(page, 'Approved 2 Transactions')).toBeVisible();
					await undo.click();
					await expect(
						page.getByRole('button', {
							name: new RegExp(`^Approve ${older}, `)
						})
					).toBeFocused();
				}
			);
		}
	},
	'approve-phone': {
		title:
			'on a 320 px phone, Approve keeps a clean Transaction and Save & approve persists dirty edits',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const balance = () => centsIn(page.getByTestId('account-balance'));
			const checkingBefore = await step(
				'note the linked Checking balance and switch to phone',
				async () => {
					await page.goto('/');
					await expect(page.getByRole('heading', { name: 'Budget', level: 1 })).toBeVisible();
					await expect(page.getByRole('textbox', { name: 'Assigned for Groceries' })).toBeVisible();
					await openAccount(page, 'Checking');
					await page.setViewportSize({ width: 320, height: 640 });
					return balance();
				}
			);
			const stopTouching = await useATouchScreen(page);
			const checkingApprove = page.getByRole('button', {
				name: /^Approve SAMPLE PET SUPPLY 0311,/
			});
			const checkingPayee = page.getByRole('button', {
				name: /^SAMPLE PET SUPPLY 0311, edit/
			});
			const approveByTouch = async () => {
				await step('the first Checking approval is fully tappable without scrolling', async () => {
					await reloadOnceSaved(page);
					const sync = page.getByTestId('account-sync');
					await expect(sync).toContainText(/^Synced /);
					await expect(
						sync.getByRole('link', { name: 'Sample Credit Union' })
					).toHaveAccessibleDescription(/^Consent ends /);
					await expect(checkingApprove).toBeVisible();
					await page.evaluate(() => document.fonts.ready.then(() => undefined));
					const nav = page.getByRole('navigation', {
						name: 'Sections',
						exact: true
					});
					await expect(nav).toBeVisible();
					const hit = await checkingApprove.evaluate((button) => {
						const { x, y, width, height } = button.getBoundingClientRect();
						return {
							x,
							y,
							width,
							height,
							misses: [y + 1, y + height / 2, y + height - 1].filter(
								(at) => !button.contains(document.elementFromPoint(x + width / 2, at))
							)
						};
					});
					expect(await page.evaluate(() => window.scrollY)).toBe(0);
					expect(hit.width).toBeGreaterThanOrEqual(44);
					expect(hit.height).toBeGreaterThanOrEqual(44);
					expect(
						hit.misses,
						`Approve at y=${String(hit.y)}–${String(hit.y + hit.height)} has covered touch points`
					).toEqual([]);
					await expectClearOf(checkingApprove, nav);
					await expectNothingPastTheRightEdge(page);
				});
				await step('touching Approve saves the row, keeps balance and moves focus', async () => {
					const box = await checkingApprove.boundingBox();
					if (!box) throw new Error('Missing Approve target');
					const screen = await touchscreen(page);
					await withCleanup(
						async () => {
							await screen.touch('touchStart', [
								{
									id: 1,
									x: box.x + box.width / 2,
									y: box.y + box.height - 2
								}
							]);
							await screen.touch('touchEnd', []);
						},
						async () => {
							await screen.detach();
						}
					);
					await expect(checkingApprove).toHaveCount(0);
					await expect(receipt(page, 'Approved SAMPLE PET SUPPLY 0311')).toBeVisible();
					await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeFocused();
					await expect.poll(balance).toBe(checkingBefore);
				});
				await step('the Checking approval and balance survive reload', async () => {
					await reloadOnceSaved(page);
					await expect(checkingPayee).toBeVisible();
					await expect(checkingApprove).toHaveCount(0);
					await expect.poll(balance).toBe(checkingBefore);
				});
				await page.setViewportSize({ width: 1280, height: 800 });
				const before = await step('note the Card balance', async () => {
					await page.goto('/');
					await openAccount(page, 'Card');
					return balance();
				});
				await page.setViewportSize({ width: 320, height: 640 });
				const table = page.locator('[data-slot="table-container"]');
				const expectThreeRows = async () => {
					const rows = table.getByRole('row').filter({
						has: page.getByRole('button', { name: /edit Transaction on/ })
					});
					const nav = page.getByRole('navigation', {
						name: 'Sections',
						exact: true
					});
					expect(await page.evaluate(() => window.scrollY)).toBe(0);
					for (let i = 0; i < 3; i++) await expectClearOf(rows.nth(i), nav);
				};

				await step(
					'the named Card register reaches its first approval without scrolling',
					async () => {
						const approve = table.getByRole('button', {
							name: /^Approve SAMPLE BOOKSHOP 0193,/
						});
						await expectClearOf(
							approve,
							page.getByRole('navigation', { name: 'Sections', exact: true })
						);
						await expectThreeRows();
						await approve.click({ trial: true });
						await expect(page.getByTestId('account-sync')).toHaveCount(0);
						await expect(
							page.getByRole('heading', { level: 1, name: 'Card' })
						).toHaveAccessibleDescription('Credit card Account');
					}
				);

				await step(
					'Accounts lists the Unapproved bookshop row without sideways scroll',
					async () => {
						await page.goto('/transactions');
						await expect(
							page.getByRole('heading', {
								level: 1,
								name: 'Transactions',
								exact: true
							})
						).toBeVisible();
						await expect(
							table.getByRole('button', {
								name: /^SAMPLE BOOKSHOP 0193, Unapproved/
							})
						).toBeVisible();
						expect(
							await table.evaluate((container) => container.scrollWidth <= container.clientWidth)
						).toBe(true);
						await expectNothingPastTheRightEdge(page);
					}
				);

				await step('three Transactions show above the tab bar without scrolling', async () => {
					await expectThreeRows();
					await expectClearOf(
						table.getByRole('button', { name: /edit Transaction on/ }).first(),
						page.getByRole('navigation', { name: 'Sections', exact: true })
					);
				});

				await step('the heading switches directly between registers', async () => {
					for (const name of ['Savings', 'Checking', 'All Accounts']) {
						await page.getByRole('button', { name: /^Switch Account,/ }).click();
						await page
							.getByRole('navigation', { name: 'Accounts', exact: true })
							.getByRole('link', { name: new RegExp('^' + name) })
							.click();
						await expect(
							page.getByRole('heading', {
								level: 1,
								name: name === 'All Accounts' ? 'Transactions' : name,
								exact: true
							})
						).toBeVisible();
					}
				});
				await step('approve it from its dialog', async () => {
					await table.getByRole('button', { name: /^SAMPLE BOOKSHOP 0193, Unapproved/ }).click();
					const editing = page.getByRole('dialog', {
						name: 'Edit Transaction'
					});
					const pinned = editing.locator('[data-slot="dialog-bar"]');
					for (const field of [
						editing.getByLabel('Category'),
						editing.getByRole('button', { name: 'Approve', exact: true })
					]) {
						await field.scrollIntoViewIfNeeded();
						await expectClearOf(field, pinned);
					}
					await editing.getByRole('button', { name: 'Approve', exact: true }).click();
					await expect(editing).toBeHidden();
					await expect(
						table.getByRole('button', { name: /^SAMPLE BOOKSHOP 0193, edit/ })
					).toBeVisible();
				});

				await step(
					'a dirty draft offers Save & approve instead; invalid edits stay in the dialog',
					async () => {
						await table
							.getByRole('button', {
								name: /^SAMPLE HARDWARE 2208, Unapproved/
							})
							.click();
						const editing = page.getByRole('dialog', {
							name: 'Edit Transaction'
						});
						await editing.getByLabel('Payee').fill('Sample Edited Hardware');
						await editing.getByLabel('Amount').fill('');
						const saveAndApprove = editing.getByRole('button', {
							name: 'Save & approve',
							exact: true
						});
						await expect(editing.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(
							0
						);
						await saveAndApprove.click();
						await expect(editing.getByLabel('Amount')).toHaveAttribute('aria-invalid', 'true');
						await expect(editing.getByLabel('Payee')).toHaveValue('Sample Edited Hardware');
						await editing.getByLabel('Amount').fill('40.00');
						await choose(editing.getByLabel('Category or Transfer'), 'Groceries');
						await editing.getByRole('button', { name: 'Add memo', exact: true }).click();
						await editing.getByLabel('Memo', { exact: true }).fill('Sample review note');
						await expectClearOf(saveAndApprove, editing.locator('[data-slot="dialog-bar"]'));
						await expectNothingPastTheRightEdge(page);
						await saveAndApprove.click();
						await expect(editing).toBeHidden();
						await expect(
							table.getByRole('button', {
								name: /^Sample Edited Hardware, edit/
							})
						).toBeVisible();
					}
				);

				await step(
					'reload shows the saved fields and the Card balance changes only by the edited amount',
					async () => {
						await page.setViewportSize({ width: 1280, height: 800 });
						await reloadOnceSaved(page);
						await openAccount(page, 'Card');
						await expect.poll(balance).toBe(before - 825);
						await table.getByRole('button', { name: /^Sample Edited Hardware, edit/ }).click();
						const editing = page.getByRole('dialog', {
							name: 'Edit Transaction'
						});
						await expect(editing.getByLabel('Amount')).toHaveValue('40.00');
						await expect(editing.getByLabel('Category or Transfer')).toHaveText('Groceries');
						await expect(editing.getByLabel('Memo', { exact: true })).toHaveValue(
							'Sample review note'
						);
					}
				);
			};
			await withCleanup(approveByTouch, async () => {
				await stopTouching();
			});
		}
	}
} satisfies Record<string, Journey>;
