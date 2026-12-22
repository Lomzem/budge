import { expect } from '@playwright/test';

import { formatDate } from '../../src/lib/shared/domain/date';
import { failQueryResult, withholdQueryResult } from '../heldResponse';
import { withCleanup } from '../../scripts/local/cleanup';
import { centsIn, openAccount, typed, useATouchScreen, type Journey } from './journey';

export const reconciliation = {
	'failed-preview': {
		title: 'a failed reconciliation preview blocks Save and Retry keeps the bank amount',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const preview = await failQueryResult(page, 'accounts/functions:clearedBalance');
			await step('retry checks the same Account again before allowing any adjustment', async () => {
				await page.goto('/');
				await openAccount(page, 'Checking');
				await page.getByRole('button', { name: 'Reconcile', exact: true }).click();
				const dialog = page.getByRole('dialog');
				const bank = dialog.getByLabel('Balance, per the bank');
				await bank.fill('15.00');
				await expect(dialog.getByText('Cleared balance lookup failed')).toBeVisible();
				const submit = dialog.getByRole('button', { name: 'Reconcile', exact: true });
				await expect(submit).toBeDisabled();
				await expect(dialog.getByRole('button', { name: /^The bank shows the same/ })).toHaveCount(
					0
				);
				const message = 'Account: Not found';
				preview.withErrorData({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
				await dialog.getByRole('button', { name: 'Retry' }).click();
				await expect(dialog.getByText(message)).toBeVisible();
				await expect(bank).toHaveValue('15.00');
				await expect(submit).toBeDisabled();
				await page.keyboard.press('Escape');
				await expect(dialog).toBeHidden();
				const stop = await useATouchScreen(page);
				await withCleanup(
					async () => {
						await page.getByRole('button', { name: 'Reconcile', exact: true }).click();
						await expect(dialog.getByText(message)).toBeVisible();
						await expect(dialog.getByRole('button', { name: 'Retry' })).toBeFocused();
					},
					async () => {
						await stop();
					}
				);
			});
		}
	},
	difference: {
		title: 'reconciling the seeded Card records the difference as a locked adjustment',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const preview = await withholdQueryResult(page, 'accounts/functions:clearedBalance');
			const dialog = page.getByRole('dialog');
			const reconcile = page.getByRole('button', { name: 'Reconcile', exact: true });
			const adjustment = page.getByRole('row').filter({ hasText: 'Reconciliation Adjustment' });
			const lock = adjustment.getByRole('button', {
				name: 'Reconciled: Reconciliation Adjustment, edit Transaction to unlock',
				exact: true
			});

			await step('open Card, which was never reconciled', async () => {
				await page.goto('/');
				await openAccount(page, 'Card');
				await expect(page.getByTestId('last-reconciled')).toHaveText('Not reconciled yet');
			});

			await step("Reconcile follows the Account's actions in tab order", async () => {
				await page.getByRole('button', { name: 'Card actions' }).focus();
				await page.keyboard.press('Tab');
				await expect(reconcile).toBeFocused();
			});

			const reconciledOn = await step(
				'a bank balance $1.00 more owed shows the difference; Enter records it',
				async () => {
					await page.keyboard.press('Enter');
					await preview.received(0);
					const input = dialog.getByLabel('Amount owed, per the bank');
					await expect(input).toBeFocused();
					await input.fill('5.00');
					await expect(
						dialog.getByRole('button', { name: 'Reconcile', exact: true })
					).toBeDisabled();
					await expect(
						dialog.getByRole('button', { name: /^The bank shows the same/ })
					).toBeDisabled();
					await input.press('Enter');
					await expect(dialog).toBeVisible();
					await input.clear();
					preview.release();
					const date = dialog.getByLabel('Reconciliation date');
					await expect(date).toBeVisible();
					const selectedDate = await date.inputValue();
					const clearedText = dialog.getByTestId('cleared-balance');
					await expect(clearedText).toHaveText(/\$/);
					const cardsClearedBalanceInTheInputsTerms = 'Cleared amount owed';
					await expect(dialog.getByText(cardsClearedBalanceInTheInputsTerms)).toBeVisible();
					const owed = await centsIn(clearedText);
					await expect(dialog.getByLabel('Amount owed, per the bank')).toBeFocused();
					const bankOwedOneDollarMoreThanCleared = owed + 100;
					await page.keyboard.type(typed(bankOwedOneDollarMoreThanCleared));
					await expect(dialog.getByRole('status')).toHaveText('Card debt increases by $1.00');
					await expect(dialog.getByText('Adjustment to Ready to Assign')).toBeVisible();
					await expect(dialog.getByText('−$1.00', { exact: true })).toBeVisible();
					await expect(
						dialog.getByRole('button', { name: 'Reconcile with −$1.00 adjustment' })
					).toHaveAccessibleDescription('Locks all Cleared Transactions');
					await page.keyboard.press('Enter');
					await expect(dialog).toBeHidden();
					return formatDate(selectedDate);
				}
			);

			await step(
				'the account reads Reconciled, with one locked adjustment to Ready to Assign',
				async () => {
					await expect(page.getByRole('status').filter({ hasText: 'Reconciled,' })).toHaveText(
						'Reconciled, with a Reconciliation Adjustment of −$1.00.'
					);
					await expect(page.getByTestId('last-reconciled')).toContainText(/^Reconciled \w+/);
					await expect(adjustment).toHaveCount(1);
					await expect(
						adjustment.getByText('Reconciled', { exact: true }).filter({ visible: true })
					).toHaveCount(1);
					await expect(
						adjustment.getByText('Ready to Assign').filter({ visible: true })
					).toBeVisible();
				}
			);

			await step('the adjustment opens with its amount locked and Delete unavailable', async () => {
				await adjustment
					.getByRole('button', {
						name: `Reconciliation Adjustment, edit Transaction on ${reconciledOn}`,
						exact: true
					})
					.click();
				await expect(dialog.getByLabel('Amount')).toBeDisabled();
				await expect(dialog.getByRole('button', { name: 'Delete' })).toHaveCount(0);
				await page.keyboard.press('Escape');
				await expect(dialog).toBeHidden();
			});

			await step(
				'its lock opens the same adjustment; only confirming Unlock enables edits and keeps focus in the Transaction',
				async () => {
					await lock.click();
					await expect(dialog.getByLabel('Payee', { exact: true })).toHaveValue(
						'Reconciliation Adjustment'
					);
					const amount = dialog.getByLabel('Amount', { exact: true });
					await expect(amount).toHaveValue('1.00');
					await expect(amount).toBeDisabled();
					const unlock = dialog.getByRole('button', { name: 'Unlock', exact: true });
					await unlock.click();
					const confirm = page.getByRole('alertdialog', {
						name: 'Unlock this Transaction?',
						exact: true
					});
					await confirm.getByRole('button', { name: 'Keep it locked', exact: true }).click();
					await expect(confirm).toBeHidden();
					await expect(amount).toBeDisabled();
					await unlock.click();
					await confirm.getByRole('button', { name: 'Unlock now', exact: true }).click();
					await expect(amount).toBeEnabled();
					await expect(dialog.getByRole('status').filter({ hasText: /^Unlocked/ })).toBeVisible();
					await expect(dialog.and(page.locator(':focus-within'))).toBeVisible();
					await page.keyboard.press('Escape');
					await expect(dialog).toBeHidden();
					await expect(
						adjustment.getByRole('checkbox', {
							name: `Cleared: Reconciliation Adjustment, ${reconciledOn}`,
							exact: true
						})
					).toBeChecked();
				}
			);

			await step(
				'when the bank shows the cleared balance, one tap reconciles with no new adjustment',
				async () => {
					await reconcile.click();
					await expect(dialog.getByTestId('cleared-balance')).toHaveText(/\$/);
					await dialog
						.getByRole('button', { name: /^The bank shows the same: reconcile at/ })
						.click();
					await expect(dialog).toBeHidden();
					await expect(
						page.getByRole('status').filter({ hasText: 'Reconciled. The balances matched.' })
					).toBeVisible();
					await expect(adjustment).toHaveCount(1);
					await expect(lock).toBeVisible();
				}
			);

			await step('reconciling in another tab locks the open adjustment again', async () => {
				await lock.click();
				const amount = dialog.getByLabel('Amount', { exact: true });
				await dialog.getByRole('button', { name: 'Unlock', exact: true }).click();
				await page.getByRole('alertdialog').getByRole('button', { name: 'Unlock now' }).click();
				await expect(amount).toBeEnabled();
				const other = await page.context().newPage();
				await withCleanup(
					async () => {
						await other.goto('/');
						await openAccount(other, 'Card');
						await other.getByRole('button', { name: 'Reconcile', exact: true }).click();
						await other
							.getByRole('button', { name: /^The bank shows the same: reconcile at/ })
							.click();
						await expect(other.getByRole('dialog')).toBeHidden();
						await expect(amount).toBeDisabled();
						await expect(dialog.getByRole('button', { name: 'Unlock', exact: true })).toBeVisible();
						await expect(dialog.getByText('Unlocked', { exact: true })).toHaveCount(0);
					},
					async () => {
						await other.close();
					}
				);
			});
		}
	}
} satisfies Record<string, Journey>;
