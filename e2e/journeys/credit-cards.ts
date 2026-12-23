import { expect } from '@playwright/test';

import { centsIn, openBudget, reloadOnceSaved, type Journey } from './journey';

export const creditCards = {
	debt: {
		title:
			'a card\'s Payment Category shows the card debt not yet covered, and "Assign $X" in its inspector funds it',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const seededCardsStartingDebt = 61_248;
			const group = page.getByRole('rowgroup').filter({ hasText: 'Credit Card Payments' });
			const nameButton = group.getByRole('button', { name: 'Card', exact: true });
			const readyToAssign = () => centsIn(page.getByTestId('ready-to-assign'));

			const before = await step(
				'the Credit Card Payments group shows the seeded debt',
				async () => {
					await openBudget(page);
					await expect(nameButton).toBeVisible();
					await expect(group.getByText('Unfunded debt').filter({ visible: true })).toBeVisible();
					return await readyToAssign();
				}
			);

			await step(
				'the Card inspector lists what the payment waits on, and Assign $612.48 covers the debt from Ready to Assign',
				async () => {
					await nameButton.click();
					const inspector = page.getByRole('complementary', { name: 'Card', exact: true });
					await expect(
						inspector.getByRole('button', { name: /^Waiting on Dining Out/ })
					).toBeVisible();
					const fromInspector = inspector.getByRole('button', { name: 'Assign $612.48' });
					await fromInspector.focus();
					await page.keyboard.press('Enter');
					await expect(inspector.getByRole('status')).toHaveText('Ready to Assign → Card $612.48');
					await expect(fromInspector).toHaveCount(0);
					await expect(page.getByText('Unfunded debt')).toHaveCount(0);
					await expect(inspector).toBeFocused();
					await expect.poll(readyToAssign).toBe(before - seededCardsStartingDebt);
					await reloadOnceSaved(page);
					await expect.poll(readyToAssign).toBe(before - seededCardsStartingDebt);
					await expect(page.getByText('Unfunded debt')).toHaveCount(0);
				}
			);

			await step(
				'a funded payment still shows its waiting amount and opens the hidden shortfall on a phone',
				async () => {
					await page.getByRole('button', { name: 'Row actions for Dining Out' }).click();
					await page.getByRole('menuitem', { name: 'Hide', exact: true }).click();
					const show = page.getByRole('button', { name: 'Show Dining Out' });
					await expect(show).toBeVisible();
					const waiting = group.getByText(/^Waiting \$[\d,]+\.\d{2}$/);
					await expect(waiting).toBeVisible();
					await page.setViewportSize({ width: 320, height: 640 });
					await expect(waiting).toBeVisible();
					await nameButton.click();
					const dialog = page.getByRole('dialog', { name: 'Card', exact: true });
					await dialog.getByRole('button', { name: /Waiting on Dining Out/ }).click();
					const dining = page.getByRole('dialog', { name: 'Dining Out' });
					await expect(dining.getByRole('complementary', { name: 'Dining Out' })).toBeFocused();
					await expect(dining).toContainText('Hidden');
					await expect(
						dining.getByRole('button', { name: 'Cover from another Category' })
					).toBeVisible();
					await dining.getByRole('button', { name: 'Close Dining Out' }).click();
					await expect(show).toBeVisible();
				}
			);
		}
	}
} satisfies Record<string, Journey>;
