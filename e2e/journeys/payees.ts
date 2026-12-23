import { expect } from '@playwright/test';

import type { Page } from '@playwright/test';

import {
	choose,
	expectNothingPastTheRightEdge,
	expectOnTop,
	openAccount,
	type Journey
} from './journey';

async function filledInFor(page: Page, payee: string) {
	await page.getByRole('button', { name: 'Add Transaction' }).click();
	const dialog = page.getByRole('dialog', { name: 'Add Transaction' });
	await dialog.getByLabel('Payee').fill(payee);
	const category = dialog.getByLabel('Category or Transfer');
	await expect(category).not.toHaveText('Loading…');
	const filled = (await category.innerText()).trim();
	await page.keyboard.press('Escape');
	await page
		.getByRole('alertdialog', { name: 'Discard changes' })
		.getByRole('button', { name: 'Discard' })
		.click();
	await expect(dialog).toBeHidden();
	return filled;
}

export const payees = {
	'last-category': {
		title: "a Payee's remembered Category fills in, and picking another Category keeps it",
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const dialog = page.getByRole('dialog', { name: 'Add Transaction' });
			const payee = dialog.getByLabel('Payee');
			const category = dialog.getByLabel('Category or Transfer');

			await step('open Add Transaction on Checking', async () => {
				await page.goto('/');
				await openAccount(page, 'Checking');
				await page.getByRole('button', { name: 'Add Transaction' }).click();
			});

			await step("a known Payee fills in its remembered Category; a new one doesn't", async () => {
				await payee.fill('Sample Land');
				await payee.press('ArrowDown');
				await expect(dialog.getByRole('option', { name: 'Sample Landlord' })).toHaveAttribute(
					'aria-selected',
					'true'
				);
				await payee.press('Enter');
				await expect(payee).toHaveValue('Sample Landlord');
				await expect(dialog.getByLabel('Amount')).toBeFocused();
				await expect(category).toHaveText('Rent');
				await payee.fill('Sample Land');
				await payee.press('Enter');
				await expect(payee).toHaveValue('Sample Land');
				await expect(dialog.getByLabel('Amount')).toBeFocused();
				await payee.fill('Smoke Test Florist');
				await expect(category).toHaveText('Uncategorized');
			});

			await step('a Category picked by hand survives retyping the Payee', async () => {
				await payee.fill('Sample Landlord');
				await expect(category).toHaveText('Rent');
				await choose(category, 'Groceries');
				await payee.fill('Sample Landlor');
				await payee.fill('Sample Landlord');
				await expect(category).toHaveText('Groceries');
			});

			await step(
				'Rename refuses duplicates and keeps the remembered Category across Transactions',
				async () => {
					await dialog.getByRole('button', { name: 'Rename Payee' }).click();
					const rename = page.getByRole('dialog', { name: 'Rename Payee' });
					const name = rename.getByLabel('New name for Sample Landlord on all Transactions');
					await expect(name).toHaveValue('Sample Landlord');
					await name.fill('Sample Coffee Shop');
					await name.press('Enter');
					await expect(rename.getByRole('alert')).toHaveText('Duplicate name: Sample Coffee Shop');
					await name.fill('Sample Rental Office');
					await name.press('Enter');
					await expect(rename).toBeHidden();
					await expect(payee).toHaveValue('Sample Rental Office');
					await expect(category).toHaveText('Groceries');
					await page.keyboard.press('Escape');
					await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
					await expect(dialog).toBeHidden();
					await expect(
						page.getByRole('button', { name: /^Sample Rental Office,/ }).first()
					).toBeVisible();
					expect(await filledInFor(page, 'Sample Rental Office')).toBe('Rent');
				}
			);
		}
	},
	remember: {
		title:
			"a Category picked from a row or the dialog changes the Payee's remembered one only when Remember is checked, by keyboard and on a 320 px phone",
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const listbox = page.getByRole('listbox');
			const search = page.getByRole('combobox', { name: 'Search Categories and Transfers' });
			const remember = (payee: string) =>
				page.getByRole('checkbox', { name: `Remember for ${payee}’s later imports` });
			const status = page.getByRole('status').filter({ hasText: '→' });
			let landlordRow = page.locator('[data-category]');

			await step('a one-off Category from a row leaves the remembered Rent alone', async () => {
				await page.goto('/');
				await openAccount(page, 'Checking');
				const id = await page
					.getByRole('button', { name: /Category of Sample Landlord on / })
					.first()
					.getAttribute('data-category');
				landlordRow = page.getByRole('button').and(page.locator(`[data-category="${String(id)}"]`));
				await landlordRow.click();
				await expect(remember('Sample Landlord')).toBeChecked();
				await expect(remember('Sample Landlord')).toHaveAccessibleDescription('Current: Rent');
				await remember('Sample Landlord').uncheck();
				await search.fill('groc');
				await page.keyboard.press('Enter');
				await expect(landlordRow).toHaveAccessibleName(/^Groceries, /);
				await expect(status).toHaveText('Sample Landlord → Groceries');
				expect(await filledInFor(page, 'Sample Landlord')).toBe('Rent');
			});

			await step(
				'by keyboard, Tab through the list reaches Remember, which is on again; picking the same Groceries makes it the remembered one',
				async () => {
					const inTheList = listbox.locator(':focus');
					await landlordRow.focus();
					await page.keyboard.press('ArrowDown');
					await expect(search).toBeFocused();
					await page.keyboard.press('Tab');
					await expect(inTheList).toHaveCount(1);
					await page.keyboard.press('Tab');
					await expect(remember('Sample Landlord')).toBeFocused();
					await expect(remember('Sample Landlord')).toBeChecked();
					await expect(listbox.getByRole('option', { name: 'Transfer: Savings' })).toBeEnabled();
					await page.keyboard.press('Shift+Tab');
					await expect(inTheList).toHaveCount(1);
					await page.keyboard.press('Shift+Tab');
					await expect(search).toBeFocused();
					await page.keyboard.press('Enter');
					await expect(listbox).toBeHidden();
					await expect(status).toHaveText('Sample Landlord → Groceries, remembered');
					await landlordRow.click();
					await expect(remember('Sample Landlord')).toHaveAccessibleDescription(
						'Current: Groceries'
					);
					await expect(remember('Sample Landlord')).toBeChecked();
					await page.keyboard.press('Escape');
					expect(await filledInFor(page, 'Sample Landlord')).toBe('Groceries');
				}
			);

			await step(
				'in the dialog a new Payee’s first Category defaults to remembered, with an explicit one-off opt-out',
				async () => {
					const dialog = page.getByRole('dialog', { name: 'Add Transaction' });
					const florist = 'Sample Verification Florist';
					const add = async (checked: boolean) => {
						await page.getByRole('button', { name: 'Add Transaction' }).click();
						await dialog.getByLabel('Payee').fill(florist);
						await dialog.getByLabel('Amount').fill('12.50');
						await choose(dialog.getByLabel('Category or Transfer'), 'Groceries');
						await expect(remember(florist)).toHaveAccessibleDescription('');
						await expect(remember(florist)).toBeChecked();
						if (!checked) await remember(florist).uncheck();
						await dialog.getByRole('button', { name: 'Save', exact: true }).click();
						await expect(dialog).toBeHidden();
					};
					await add(false);
					expect(await filledInFor(page, florist)).toBe('Uncategorized');
					await add(true);
					expect(await filledInFor(page, florist)).toBe('Groceries');
					await page.getByRole('button', { name: 'Add Transaction' }).click();
					await dialog.getByLabel('Payee').fill(florist);
					await expect(dialog.getByText(`Remembered for ${florist}: Groceries`)).toBeVisible();
					await expect(remember(florist)).toHaveCount(0);
				}
			);

			await step(
				'on a 320 px phone the Category opens as a sheet naming the Transaction, with its options and Remember on top of everything and tappable',
				async () => {
					await page.setViewportSize({ width: 320, height: 640 });
					await page.goto('/transactions');
					const category = page
						.getByRole('button', { name: /Category of Sample Coffee Shop on / })
						.first();
					await category.scrollIntoViewIfNeeded();
					await category.click();
					const sheet = page.getByRole('dialog', { name: /Category of Sample Coffee Shop on / });
					await expect(sheet).toContainText(/^Sample Coffee Shop\s*−\$\d/);
					await expectOnTop(listbox.getByRole('option').first());
					await expectOnTop(sheet.getByRole('button', { name: 'Close' }));
					await expectOnTop(remember('Sample Coffee Shop'));
					await expectNothingPastTheRightEdge(page);
					await remember('Sample Coffee Shop').uncheck();
					await expect(remember('Sample Coffee Shop')).not.toBeChecked();
					await sheet.getByRole('button', { name: 'Close' }).click();
					await expect(sheet).toBeHidden();
					await expect(category).toBeFocused();
				}
			);

			await step(
				'a phone keyboard that covers the lower half leaves the search, an option and Remember above it',
				async () => {
					await page.evaluate(() => {
						const keyboardOpen = Object.assign(new EventTarget(), {
							width: 320,
							height: 340,
							offsetLeft: 0,
							offsetTop: 0,
							scale: 1
						});
						Object.defineProperty(window, 'visualViewport', { value: keyboardOpen });
					});
					await page
						.getByRole('button', { name: /Category of Sample Coffee Shop on / })
						.first()
						.click();
					const keyboardTop = 340;
					await expectOnTop(search);
					await expectOnTop(listbox.getByRole('option').first());
					await expect
						.poll(async () => {
							const box = await remember('Sample Coffee Shop').boundingBox();
							return box && box.y + box.height;
						})
						.toBeLessThanOrEqual(keyboardTop);
				}
			);
		}
	}
} satisfies Record<string, Journey>;
