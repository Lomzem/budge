import { expect, type Page } from '@playwright/test';

import { localToday } from '../../src/lib/domain/dates';
import { holdResponseTo } from '../heldResponse';
import { centsIn, choose, chooseBankFile, openAccount, type Journey } from './journey';

function inventedCapitalOneCheckingAndSavingsCsv(description: string, amount: string) {
	const [year, month, day] = localToday().split('-');
	return [
		'Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance',
		`0000,${description},${month ?? ''}/${day ?? ''}/${year ?? ''},Debit,${amount},100.00`
	].join('\n');
}

async function chooseFile(page: Page, csv: string) {
	const dialog = page.getByRole('dialog', { name: 'Import a bank file' });
	await chooseBankFile(page, 'savings.csv', csv);
	await expect(dialog.getByRole('status')).toHaveText(/^1 new Transaction, 0 Matches/);
}

export const imports = {
	twin: {
		title:
			'a relabelled re-import of an imported row asks by its own label whether it is already here',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const dialog = page.getByRole('dialog', { name: 'Import a bank file' });
			const twin = dialog.getByRole('combobox', { name: /^Likely already here/ });

			await step('import one row into Savings', async () => {
				await page.goto('/');
				await openAccount(page, 'Savings');
				await page.getByRole('button', { name: 'Import file' }).click();
				await chooseFile(page, inventedCapitalOneCheckingAndSavingsCsv('SAMPLE E2E TWIN', '12.34'));
				await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
				await expect(dialog).toBeHidden();
			});

			await step('the same row, relabelled, names its visible picker by its label', async () => {
				await page.getByRole('button', { name: 'Import file' }).click();
				await chooseBankFile(
					page,
					'savings.csv',
					inventedCapitalOneCheckingAndSavingsCsv('SAMPLE E2E TWIN RELABELLED', '12.34')
				);
				await expect(twin).toBeVisible();
				await expect(twin).toHaveText('Skip this row');
			});

			await step('adding it as new imports both rows', async () => {
				await twin.click();
				await page.getByRole('option', { name: 'Add it as new' }).click();
				await expect(twin).toHaveText('Add it as new');
				await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
				await expect(dialog).toBeHidden();
				await expect(
					page.getByRole('button', { name: /^SAMPLE E2E TWIN RELABELLED/ })
				).toBeVisible();
			});
		}
	},
	approve: {
		title:
			'Import file opens on the File field, an imported row arrives Unapproved, and Approve clears it',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const dialog = page.getByRole('dialog', { name: 'Import a bank file' });
			const approve = page.getByRole('button', { name: /^Approve SAMPLE E2E BOOKSHOP/ });

			await step('the sidebar counts Unapproved Transactions; open Savings', async () => {
				await page.goto('/');
				const sidebar = page.getByRole('navigation', { name: 'Sections and Accounts' });
				await expect(
					sidebar.getByRole('link', { name: /^Transactions \d+ Unapproved$/ })
				).toBeVisible();
				await openAccount(page, 'Savings');
			});

			await step(
				'Import file opens on the File field for this Account, then previews and saves a one-row file',
				async () => {
					await page.getByRole('button', { name: 'Import file' }).click();
					await expect(dialog.getByLabel('Account')).toHaveText('Savings');
					await expect(dialog.getByLabel('File')).toBeFocused();
					await expect(dialog.getByText('Set the cutover date before importing')).toBeHidden();
					await chooseFile(
						page,
						inventedCapitalOneCheckingAndSavingsCsv('SAMPLE E2E BOOKSHOP', '23.45')
					);
					await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
					await expect(dialog).toBeHidden();
				}
			);

			await step('the row arrives Unapproved, and Approve clears it', async () => {
				await expect(approve).toBeVisible();
				await approve.click();
				await expect(approve).toBeHidden();
				await expect(page.getByRole('button', { name: /^SAMPLE E2E BOOKSHOP/ })).toBeVisible();
			});

			await step(
				'All Accounts filtered to Savings imports there, and changing Account imports into Checking instead',
				async () => {
					const savingsBefore = await centsIn(page.getByTestId('account-balance'));
					await openAccount(page, 'Checking');
					const checkingBefore = await centsIn(page.getByTestId('account-balance'));
					await page.goto('/transactions');
					await choose(page.getByLabel('Account', { exact: true }), 'Savings');
					await page.getByRole('button', { name: 'Import file' }).click();
					await expect(dialog.getByLabel('Account')).toHaveText('Savings');
					await expect(dialog.getByLabel('File')).toBeFocused();
					await chooseFile(
						page,
						inventedCapitalOneCheckingAndSavingsCsv('SAMPLE FILTERED IMPORT', '17.25')
					);
					await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
					await expect(dialog).toBeHidden();
					await expect(
						page.getByRole('button', { name: /^SAMPLE FILTERED IMPORT, Unapproved/ })
					).toBeVisible();
					await page.getByRole('button', { name: 'Import file' }).click();
					await expect(dialog.getByLabel('Account')).toHaveText('Savings');
					await expect(dialog.getByLabel('File')).toBeFocused();
					await choose(dialog.getByLabel('Account'), 'Checking');
					await expect(dialog.getByLabel('Account')).toHaveText('Checking');
					await chooseFile(
						page,
						inventedCapitalOneCheckingAndSavingsCsv('SAMPLE CHANGED ACCOUNT IMPORT', '14.50')
					);
					await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
					await expect(dialog).toBeHidden();
					await expect(
						page.getByRole('button', { name: /^SAMPLE CHANGED ACCOUNT IMPORT/ })
					).toHaveCount(0);
					await openAccount(page, 'Savings');
					await expect
						.poll(() => centsIn(page.getByTestId('account-balance')))
						.toBe(savingsBefore - 1725);
					await openAccount(page, 'Checking');
					await expect(
						page.getByRole('button', { name: /^SAMPLE CHANGED ACCOUNT IMPORT, Unapproved/ })
					).toBeVisible();
					await expect
						.poll(() => centsIn(page.getByTestId('account-balance')))
						.toBe(checkingBefore - 1450);
				}
			);
		}
	},
	'late-save': {
		title: 'an import save that finishes after the dialog was closed leaves the next opening alone',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const commit = await holdResponseTo(page, 'imports:commit');
			const dialog = page.getByRole('dialog', { name: 'Import a bank file' });

			await step('save an import into Savings, hold its response, and cancel', async () => {
				await page.goto('/');
				await openAccount(page, 'Savings');
				await page.getByRole('button', { name: 'Import file' }).click();
				await chooseFile(
					page,
					inventedCapitalOneCheckingAndSavingsCsv('SAMPLE E2E SLOW CAFE', '9.87')
				);
				await dialog.getByRole('button', { name: /^Import \d+ rows?$/ }).click();
				await commit.held;
				await dialog.getByRole('button', { name: 'Cancel' }).click();
				await expect(dialog).toBeHidden();
			});

			await step('reopen Import file, then release the held save', async () => {
				await page.getByRole('button', { name: 'Import file' }).click();
				await expect(dialog.getByLabel('File')).toHaveValue('');
				await expect(dialog.getByLabel('File')).toBeEnabled();
				commit.release();
			});

			await step(
				'the import lands in the list, and the reopened dialog stays empty and usable',
				async () => {
					await expect(
						page.getByRole('button', { name: /^SAMPLE E2E SLOW CAFE/ }).first()
					).toBeVisible();
					await expect(dialog.getByLabel('File')).toBeEnabled();
					await expect(dialog).toHaveAttribute('data-state', 'open');
					await expect(dialog.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
				}
			);
		}
	}
} satisfies Record<string, Journey>;
