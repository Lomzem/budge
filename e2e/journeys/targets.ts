import { expect } from '@playwright/test';

import { ordinal } from '../../src/lib/domain/dates';
import {
	cents,
	centsIn,
	choose,
	openBudget,
	tap,
	typed,
	useATouchScreen,
	reloadOnceSaved,
	type Journey
} from './journey';

export const targets = {
	monthly: {
		title:
			'a Target shows its progress, "Assign $X" in the table funds it, and it is listed as Upcoming',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const name = 'Emergency Fund';
			const assigned = async () =>
				cents(await page.getByRole('textbox', { name: `Assigned for ${name}` }).inputValue());
			const region = page.getByRole('region', { name });
			const dialog = page.getByRole('dialog');
			const bar = page.getByRole('progressbar', { name: `${name} Target` }).first();
			const upcoming = page.getByRole('region', { name: 'Upcoming' });
			const row = upcoming.getByRole('listitem').filter({ hasText: name });
			const nameButton = page.getByRole('button', { name, exact: true });

			const twentyFiveDollarsMoreThanAssigned = await step(
				'open the Emergency Fund inspector',
				async () => {
					await openBudget(page);
					const before = await assigned();
					await nameButton.click();
					return before + 2_500;
				}
			);

			await step(
				'a Target to set aside $25 more, due today, is $25.00 short and not funded',
				async () => {
					await region.getByRole('button', { name: 'Add Target' }).click();
					await dialog
						.getByLabel('Amount', { exact: true })
						.fill(typed(twentyFiveDollarsMoreThanAssigned));
					await dialog.getByLabel('Set aside the amount', { exact: true }).check();
					await choose(
						dialog.getByLabel('Due day', { exact: true }),
						`The ${ordinal(new Date().getDate())}`
					);
					await dialog.getByRole('button', { name: 'Save' }).click();
					await expect(dialog).toBeHidden();
					await expect(region.getByText('$25.00 more needed')).toBeVisible();
					await expect
						.poll(async () => Number(await bar.getAttribute('aria-valuenow')))
						.toBeLessThan(100);
					await expect(upcoming).toHaveCount(0);
					await nameButton.click();
					await expect(row).toContainText('Not funded');
					await expect(row).not.toContainText(/\b(Funded|No)\b/);
					const ready = await centsIn(page.getByTestId('ready-to-assign'));
					await row.getByRole('button').click();
					await expect(region).toContainText('$25.00 more needed');
					await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(ready);
				}
			);

			await step('Assign $25.00 in the table funds it, as the inspector offers too', async () => {
				await expect(region.getByRole('button', { name: 'Assign $25.00' })).toBeVisible();
				const fromTable = page.getByRole('button', {
					name: `Assign $25.00 to ${name}`,
					exact: true
				});
				await fromTable.click();
				await expect(bar).toHaveAttribute('aria-valuenow', '100');
				await expect(region).not.toContainText(/\bFunded\b/);
				await expect(fromTable).toHaveCount(0);
				await expect(region.getByRole('button', { name: 'Assign $25.00' })).toHaveCount(0);
				await expect(nameButton).toBeFocused();
				await nameButton.click();
				await expect(row).toBeVisible();
				await expect(row).not.toContainText(/\b(Not funded|Funded|No)\b/);
				await expect.poll(assigned).toBe(twentyFiveDollarsMoreThanAssigned);
				await reloadOnceSaved(page);
				await expect.poll(assigned).toBe(twentyFiveDollarsMoreThanAssigned);
			});

			await step(
				'on a 320 px phone Upcoming is collapsed before the table and opens the due month',
				async () => {
					await page.goto('about:blank');
					await page.setViewportSize({ width: 320, height: 640 });
					const stopTouching = await useATouchScreen(page);
					await openBudget(page);
					const month = page.getByRole('button', { name: /, choose a month$/ });
					const dueMonth = await month.getAttribute('aria-label');
					await tap(page, page.getByRole('button', { name: 'Previous month', exact: true }));
					await expect(month).not.toHaveAccessibleName(dueMonth ?? '');
					const disclosure = upcoming.getByRole('button', { name: /^Upcoming/ });
					await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
					await expect(row).toHaveCount(0);
					await expect(disclosure).toBeInViewport();
					await tap(page, disclosure);
					await expect(row.getByRole('button')).toBeInViewport();
					await expect(row).toContainText('Target');
					const ready = await centsIn(page.getByTestId('ready-to-assign'));
					await tap(page, row.getByRole('button'));
					await expect(dialog).toHaveAccessibleName(name);
					await expect(month).toHaveAccessibleName(dueMonth ?? '');
					await expect(dialog.getByRole('textbox', { name: 'Assigned this month' })).toHaveValue(
						typed(twentyFiveDollarsMoreThanAssigned)
					);
					await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(ready);

					await tap(page, dialog.getByRole('button', { name: `${name} actions` }));
					await tap(page, page.getByRole('menuitem', { name: 'Hide', exact: true }));
					await expect(dialog).toBeHidden();
					await expect(row).toContainText('Hidden');
					await tap(page, row.getByRole('button'));
					await expect(dialog).toHaveAccessibleName(name);
					await expect(dialog.getByRole('textbox', { name: 'Assigned this month' })).toHaveValue(
						typed(twentyFiveDollarsMoreThanAssigned)
					);
					await tap(page, dialog.getByRole('button', { name: `Close ${name}` }));
					await expect(
						page
							.getByRole('region', { name: 'Hidden', exact: true })
							.getByRole('button', { name: `Show ${name}` })
					).toBeVisible();
					await reloadOnceSaved(page);
					await expect(
						page
							.getByRole('region', { name: 'Hidden', exact: true })
							.getByRole('button', { name: `Show ${name}` })
					).toBeVisible();
					await page.goto('about:blank');
					await stopTouching();
				}
			);
		}
	}
} satisfies Record<string, Journey>;
