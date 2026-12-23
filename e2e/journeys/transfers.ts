import { expect, type Locator, type Page } from '@playwright/test';

import { localToday } from '../../src/lib/shared/domain/date';
import { withholdQueryResult } from '../heldResponse';
import { withCleanup } from '../../scripts/local/cleanup';
import {
	centsIn,
	choose,
	chooseBankFile,
	openAccount,
	openImport,
	reloadOnceSaved,
	type Journey
} from './journey';

const balance = (page: Page) => () => centsIn(page.getByTestId('account-balance'));

async function importRow(page: Page, bankText: string, type: 'Debit' | 'Credit') {
	const [year, month, day] = localToday().split('-');
	const csv = [
		'Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance',
		`0000,${bankText},${month ?? ''}/${day ?? ''}/${year ?? ''},${type},31.17,100.00`
	].join('\n');
	await openImport(page);
	const dialog = page.getByRole('dialog', { name: 'Import a bank file' });
	await expect(dialog.getByLabel('Account')).not.toHaveText('Pick an Account');
	await chooseBankFile(page, 'bank.csv', csv);
	await expect(dialog.getByRole('status')).toHaveText(/^1 new,/);
	await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
	await expect(dialog).toBeHidden();
}

async function editChecking(page: Page, memo: string, change: (editor: Locator) => Promise<void>) {
	const other = await page.context().newPage();
	await withCleanup(
		async () => {
			await other.goto('/');
			await openAccount(other, 'Checking');
			await other
				.getByRole('row')
				.filter({ hasText: memo })
				.getByRole('button', { name: /^Transfer/ })
				.click();
			const editor = other.getByRole('dialog');
			await change(editor);
			await editor.getByRole('button', { name: 'Save', exact: true }).click();
			await expect(editor).toBeHidden();
		},
		async () => {
			await other.close();
		}
	);
}

export const transfers = {
	pair: {
		title: 'a Transfer appears in both Accounts, and deleting one side deletes both',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const memo = 'Smoke test Transfer';
			const row = page.getByRole('row').filter({ hasText: memo });
			const dialog = page.getByRole('dialog');

			const before = await step('note the Savings and Checking balances', async () => {
				await page.goto('/');
				await openAccount(page, 'Savings');
				const savings = await balance(page)();
				await openAccount(page, 'Checking');
				return { savings, checking: await balance(page)() };
			});

			await step('a $12.34 Transfer to Savings has no Payee and leaves Checking', async () => {
				await page.getByRole('button', { name: 'Add Transaction' }).click();
				await choose(dialog.getByLabel('Category or Transfer'), 'Transfer: Savings');
				await expect(dialog.getByLabel('Payee')).toBeHidden();
				await dialog.getByLabel('Amount').fill('12.34');
				await dialog.getByRole('button', { name: 'Add memo', exact: true }).click();
				await dialog.getByLabel('Memo').fill(memo);
				const date = dialog.getByLabel('Date', { exact: true });
				const save = dialog.getByRole('button', {
					name: 'Save',
					exact: true
				});
				await date.fill('');
				await save.click();
				await expect(date).toBeFocused();
				await expect(date).toHaveAccessibleDescription('Invalid date');
				await date.fill('2000-01-01');
				await save.click();
				await expect(date).toHaveAccessibleDescription(/^Date: from /);
				await expect(date).toBeFocused();
				await date.fill(localToday());
				await expect(date).not.toHaveAttribute('aria-invalid');
				await save.click();
				await expect(dialog).toBeHidden();
				const otherAccountInPlaceOfACategory = row.getByText('To Savings');
				await expect(otherAccountInPlaceOfACategory.filter({ visible: true })).toBeVisible();
				await expect.poll(balance(page)).toBe(before.checking - 1234);
			});

			await step('it arrives in Savings, from Checking', async () => {
				await openAccount(page, 'Savings');
				expect(await balance(page)()).toBe(before.savings + 1234);
				await expect(row.getByText('From Checking').filter({ visible: true })).toBeVisible();
			});

			await step(
				'deleting from the Savings side takes both sides out and leaves focus on a neighboring row',
				async () => {
					await row.getByRole('button', { name: /^Transfer/ }).click();
					const category = dialog.getByLabel('Category or Transfer');
					await choose(category, 'Groceries');
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					const replace = page.getByRole('alertdialog', {
						name: 'Replace Transfer'
					});
					await expect(replace).toContainText('Checking balance +$12.34');
					await replace.getByRole('button', { name: 'Cancel' }).click();
					await choose(category, 'Transfer: Checking');
					await dialog.getByRole('button', { name: 'Delete' }).click();
					const remove = page.getByRole('alertdialog');
					await expect(remove).toContainText('Savings balance −$12.34');
					await expect(remove).toContainText('Checking balance +$12.34');
					await remove.getByRole('button', { name: 'Delete permanently' }).click();
					await expect(row).toHaveCount(0);
					await expect(page.locator('[data-edit]:focus')).toBeVisible();
					await expect.poll(balance(page)).toBe(before.savings);
					await openAccount(page, 'Checking');
					await expect(row).toHaveCount(0);
				}
			);

			const locked = row.getByRole('button', { name: /^Reconciled: Transfer/ });
			const amount = dialog.getByLabel('Amount', { exact: true });
			const revised = memo + ' verified';
			async function unlock() {
				await dialog.getByRole('button', { name: 'Unlock', exact: true }).click();
				await page.getByRole('alertdialog').getByRole('button', { name: 'Unlock' }).click();
			}

			await step(
				'a memo changed in another tab keeps the Transfer locked until reviewed',
				async () => {
					await page.getByRole('button', { name: 'Add Transaction' }).click();
					await choose(dialog.getByLabel('Category or Transfer'), 'Transfer: Savings');
					await dialog.getByLabel('Amount').fill('9');
					await dialog.getByRole('button', { name: 'Add memo', exact: true }).click();
					await dialog.getByLabel('Memo').fill(memo);
					const save = dialog.getByRole('button', {
						name: 'Save',
						exact: true
					});
					await save.click();
					await expect(dialog).toBeHidden();
					const cleared = row.getByRole('checkbox', {
						name: /^Cleared: Transfer/
					});
					await cleared.check();
					await expect(cleared).toBeEnabled();
					await page.getByRole('button', { name: 'Reconcile', exact: true }).click();
					await dialog.getByRole('button', { name: /^Reconcile at/ }).click();
					await locked.click();
					await expect(amount).toBeDisabled();
					await editChecking(page, memo, (editor) =>
						editor.getByLabel('Memo', { exact: true }).fill(revised)
					);
					await expect(page.locator('tr').filter({ hasText: revised })).toHaveCount(1);
					await unlock();
					await expect(dialog.getByRole('alert')).toHaveText('Transfer: Changed elsewhere');
					await expect(amount).toBeDisabled();
					await expect(dialog.getByLabel('Memo', { exact: true })).toHaveValue(memo);
					await page.keyboard.press('Escape');
					await expect(dialog).toBeHidden();
				}
			);

			await step(
				'unlock the reviewed Transfer and edit its amount in the same dialog',
				async () => {
					await locked.click();
					await expect(dialog.getByLabel('Memo', { exact: true })).toHaveValue(revised);
					await expect(amount).toBeDisabled();
					await unlock();
					await amount.fill('10');
					const save = dialog.getByRole('button', {
						name: 'Save',
						exact: true
					});
					await save.click();
					await expect(dialog).toBeHidden();
					await expect.poll(balance(page)).toBe(before.checking - 1000);
				}
			);

			await step('moving the expense into Savings also removes its deposit', async () => {
				const save = dialog.getByRole('button', {
					name: 'Save',
					exact: true
				});
				await openAccount(page, 'Savings');
				await expect.poll(balance(page)).toBe(before.savings + 1000);
				await openAccount(page, 'Checking');
				await choose(
					row.getByRole('button', { name: /^To Savings, Category of / }),
					'Transfer: Card'
				);
				const inline = page.getByRole('alertdialog', {
					name: 'Replace Transfer'
				});
				await expect(
					inline.getByRole('row', {
						name: 'Savings +$10.00 Move → Card',
						exact: true
					})
				).toBeVisible();
				await inline.getByRole('button', { name: 'Keep Transfer' }).click();
				await row.getByRole('button', { name: /^Transfer/ }).click();
				await choose(dialog.getByLabel('Category or Transfer'), 'Groceries');
				await choose(dialog.getByLabel('Account', { exact: true }), 'Savings');
				await save.click();
				const confirm = page.getByRole('alertdialog', {
					name: 'Replace Transfer'
				});
				await expect(confirm).toContainText('Savings balance −$20.00');
				await confirm.getByRole('button', { name: 'Save' }).click();
				await expect(dialog).toBeHidden();
				await expect.poll(balance(page)).toBe(before.checking);
				await openAccount(page, 'Savings');
				await reloadOnceSaved(page);
				await expect.poll(balance(page)).toBe(before.savings - 1000);
				await expect(row).toContainText('Groceries');
			});
		}
	},
	'review-import': {
		title: 'a changed import needs a fresh review before it replaces a Transfer side',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const dialog = page.getByRole('dialog');
			const save = dialog.getByRole('button', { name: 'Save', exact: true });
			const confirm = page.getByRole('alertdialog', {
				name: 'Replace Transfer'
			});
			const memo = 'Payment from Checking';
			const receipt = 'Keep this receipt';
			await step('review a Card import in place of the Savings deposit', async () => {
				await page.goto('/');
				await openAccount(page, 'Card');
				await importRow(page, 'SAMPLE CARD PAYMENT', 'Credit');
				const approve = page.getByRole('button', {
					name: /^Approve SAMPLE CARD PAYMENT,/
				});
				await approve.click();
				await expect(approve).toBeHidden();
				await openAccount(page, 'Checking');
				await importRow(page, 'SAMPLE PAYMENT OUT', 'Debit');
				await choose(
					page.getByRole('button', {
						name: /Category of SAMPLE PAYMENT OUT on /
					}),
					'Transfer: Savings'
				);
				await page
					.getByRole('row')
					.filter({ hasText: 'To Savings' })
					.filter({ hasText: '31.17' })
					.getByRole('button', { name: /^Transfer/ })
					.click();
				await choose(dialog.getByLabel('Category or Transfer'), 'Transfer: Card');
				await expect(
					dialog.getByRole('radio', {
						name: /^Link the import SAMPLE CARD PAYMENT/
					})
				).toBeChecked();
				await dialog.getByRole('button', { name: 'Add memo', exact: true }).click();
				await dialog.getByLabel('Memo', { exact: true }).fill(memo);
				await save.click();
				await expect(confirm).toContainText('Savings balance −$31.17');
			});

			await step('edit only the Card memo in another tab', async () => {
				const other = await page.context().newPage();
				await withCleanup(
					async () => {
						await other.goto('/');
						await openAccount(other, 'Card');
						await other.getByRole('button', { name: /^SAMPLE CARD PAYMENT,/ }).click();
						const editor = other.getByRole('dialog');
						await editor.getByRole('button', { name: 'Add memo', exact: true }).click();
						await editor.getByLabel('Memo', { exact: true }).fill(receipt);
						await editor.getByRole('button', { name: 'Save', exact: true }).click();
						await expect(editor).toBeHidden();
						await expect(other.getByRole('row').filter({ hasText: receipt })).toBeVisible();
					},
					async () => {
						await other.close();
					}
				);
			});

			await step('keep the draft and review the new memo before confirming again', async () => {
				const accept = confirm.getByRole('button', { name: 'Save' });
				await accept.click();
				await expect(dialog.getByRole('alert')).toHaveText('Import: Changed elsewhere');
				await expect(dialog.getByLabel('Memo', { exact: true })).toHaveValue(memo);
				await expect(dialog.getByRole('radio', { name: /Keep this receipt/ })).toBeChecked();
				await save.click();
				await accept.click();
				await expect(dialog).toBeHidden();
				await openAccount(page, 'Card');
				await reloadOnceSaved(page);
				await expect(page.getByRole('row').filter({ hasText: memo })).toContainText(
					'From Checking'
				);
				await expect(page.getByRole('row').filter({ hasText: 'SAMPLE CARD PAYMENT' })).toHaveCount(
					0
				);
			});
		}
	},
	'import-link': {
		title: 'a Transfer from an import links the other import instead of a duplicate',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const memo = 'Smoke test linked Transfer';
			const dialog = page.getByRole('dialog');
			const linked = page.getByRole('row').filter({ hasText: memo });
			const leftovers = page.getByRole('row').filter({ hasText: /SAMPLE E2E XFER (IN|OUT)/ });

			const lookup = await withholdQueryResult(page, 'transactions/functions:transferCandidates');

			await step('import the two sides into Savings and Checking', async () => {
				await page.goto('/');
				await openAccount(page, 'Savings');
				await importRow(page, 'SAMPLE E2E XFER IN', 'Credit');
				await page.getByRole('button', { name: /^SAMPLE E2E XFER IN,/ }).click();
				await dialog.getByRole('button', { name: 'Add memo', exact: true }).click();
				await dialog.getByLabel('Memo').fill('Deposit receipt');
				await dialog.getByRole('button', { name: 'Save & approve', exact: true }).click();
				await expect(dialog).toBeHidden();
				await openAccount(page, 'Checking');
				await importRow(page, 'SAMPLE E2E XFER OUT', 'Debit');
			});

			await step(
				'overlapping Transfer lookups hand off the latest pick in either completion order and offer to link the Savings import',
				async () => {
					const picker = page.getByRole('button', {
						name: /Category of SAMPLE E2E XFER OUT on /
					});
					const approveRow = page.getByRole('button', {
						name: /^Approve SAMPLE E2E XFER OUT,/
					});

					const first = lookup.count();
					await choose(picker, 'Transfer: Card');
					await choose(picker, 'Transfer: Savings');
					await Promise.all([lookup.received(first), lookup.received(first + 1)]);
					lookup.releaseOne(first + 1);
					await expect(dialog.getByLabel('Category or Transfer')).toHaveText('Transfer: Savings');
					await dialog.getByRole('button', { name: 'Close', exact: true }).click();
					await page
						.getByRole('alertdialog')
						.getByRole('button', { name: 'Discard', exact: true })
						.click();
					await expect(dialog).toBeHidden();
					lookup.releaseOne(first);
					await expect(dialog).toBeHidden();
					await expect(picker).toHaveAccessibleName(/^Uncategorized, /);

					const next = lookup.count();
					await choose(picker, 'Transfer: Card');
					await choose(picker, 'Transfer: Savings');
					await Promise.all([lookup.received(next), lookup.received(next + 1)]);
					lookup.releaseOne(next);
					await expect(dialog).toBeHidden();
					await expect(approveRow).toBeDisabled();
					lookup.release();
					await expect(dialog.getByLabel('Category or Transfer')).toHaveText('Transfer: Savings');
					await expect(
						dialog.getByRole('radio', {
							name: /^Link the import SAMPLE E2E XFER IN.*Deposit receipt/
						})
					).toBeChecked();
					await expect(dialog).toContainText('Savings balance $0.00');
					await dialog.getByRole('button', { name: 'Add memo', exact: true }).click();
					await dialog.getByLabel('Memo').fill(memo);
					await dialog.getByRole('button', { name: 'Save & approve', exact: true }).click();
					await expect(dialog).toBeHidden();
					await expect(linked.getByText('To Savings').filter({ visible: true })).toBeVisible();
				}
			);

			await step(
				'the Savings import became the other side, with no Uncategorized duplicate left',
				async () => {
					await openAccount(page, 'Savings');
					await expect(linked).toHaveCount(1);
					await expect(linked.getByText('From Checking').filter({ visible: true })).toBeVisible();
					await expect(leftovers).toHaveCount(0);
				}
			);

			const revised = memo + ' revised';
			await step(
				'a new memo on the Checking side survives both the open confirmation and a second save',
				async () => {
					await linked.getByRole('button', { name: /^Transfer/ }).click();
					await choose(dialog.getByLabel('Category or Transfer'), 'Groceries');
					const save = dialog.getByRole('button', {
						name: 'Save',
						exact: true
					});
					await save.click();
					const confirm = page.getByRole('alertdialog', {
						name: 'Replace Transfer'
					});
					await expect(confirm).toContainText('Checking balance +$31.17');
					await editChecking(page, memo, (editor) =>
						editor.getByLabel('Memo', { exact: true }).fill(revised)
					);

					await expect(page.locator('tr').filter({ hasText: revised })).toHaveCount(1);
					for (const attempt of [1, 2]) {
						if (attempt === 2) await save.click();
						await expect(confirm).toContainText('Checking balance +$31.17');
						await confirm.getByRole('button', { name: 'Save' }).click();
						await expect(confirm).toBeHidden();
						await expect(save).toBeEnabled();
						await expect(dialog.getByRole('alert')).toHaveText('Transfer: Changed elsewhere');
						await expect(dialog.getByLabel('Memo', { exact: true })).toHaveValue(memo);
					}
					await dialog.getByRole('button', { name: 'Close', exact: true }).click();
					await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
					await expect(dialog).toBeHidden();
					await reloadOnceSaved(page);
					await expect(linked).toContainText(revised);
				}
			);

			await step(
				'a change in another tab requires a new confirmation before removing the linked import',
				async () => {
					const savings = await balance(page)();
					await linked.getByRole('button', { name: /^Transfer/ }).click();
					await expect(dialog.getByLabel('Memo', { exact: true })).toHaveValue(revised);
					await choose(dialog.getByLabel('Category or Transfer'), 'Groceries');
					const save = dialog.getByRole('button', {
						name: 'Save',
						exact: true
					});
					await save.click();
					const confirm = page.getByRole('alertdialog', {
						name: 'Replace Transfer'
					});
					await expect(confirm).toContainText('Checking balance +$31.17');

					await editChecking(page, memo, async (editor) => {
						await editor.getByLabel('Amount', { exact: true }).fill('41.17');
						await expect(editor).toContainText('Savings balance +$10.00');
					});

					await expect.poll(balance(page)).toBe(savings + 1000);
					await expect(confirm).toContainText('Checking balance +$31.17');
					await confirm.getByRole('button', { name: 'Save' }).click();
					await expect(dialog.getByRole('alert')).toHaveText('Transfer: Changed elsewhere');
					await expect(dialog.locator(':focus')).toHaveCount(1);
					await save.click();
					await expect(confirm).toContainText('Checking balance +$41.17');
					await confirm.getByRole('button', { name: 'Save' }).click();
					await expect(dialog).toBeHidden();
					await expect(linked).toContainText('Groceries');
					await expect(linked).toContainText(revised);
					await openAccount(page, 'Checking');
					await expect(linked).toHaveCount(0);
				}
			);
		}
	}
} satisfies Record<string, Journey>;
