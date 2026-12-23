import { expect } from '@playwright/test';

import {
	addDays,
	formatMonth,
	localToday,
	monthOf,
	ordinal
} from '../../src/lib/shared/domain/date';
import { formatCents } from '../../src/lib/shared/domain/money';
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
			const region = page.getByRole('complementary', { name });
			const dialog = page.getByRole('dialog');
			const targetAmount = dialog.getByLabel('Amount', { exact: true });
			const categoryRow = page.getByRole('row').filter({
				has: page.getByRole('textbox', { name: `Assigned for ${name}` })
			});
			const bar = categoryRow.getByRole('progressbar', { name: `${name} Target` });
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
					await targetAmount.fill(typed(twentyFiveDollarsMoreThanAssigned));
					await dialog.getByLabel('Set aside the amount', { exact: true }).check();
					await choose(
						dialog.getByLabel('Due day', { exact: true }),
						`The ${ordinal(new Date().getDate())}`
					);
					await dialog.getByRole('button', { name: 'Save' }).click();
					await expect(dialog).toBeHidden();
					await expect(region.getByRole('button', { name: 'Assign $25.00' })).toBeVisible();
					await expect(
						categoryRow.getByRole('button', { name: 'Assign $25.00 to Emergency Fund' })
					).toBeVisible();
					await expect
						.poll(async () => Number(await bar.getAttribute('aria-valuenow')))
						.toBeLessThan(100);
					await expect(upcoming).toHaveCount(0);
					await nameButton.click();
					await expect(row).toContainText('Not funded');
					await expect(row).not.toContainText(/\b(Funded|No)\b/);
					const ready = await centsIn(page.getByTestId('ready-to-assign'));
					await row.getByRole('button').click();
					await expect(region.getByRole('button', { name: 'Assign $25.00' })).toBeVisible();
					await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(ready);
				}
			);

			const readyBeforeFunding = await step(
				'Assign $25.00 in the table funds both Target bars',
				async () => {
					await expect(region.getByRole('button', { name: 'Assign $25.00' })).toBeVisible();
					const fromTable = page.getByRole('button', {
						name: `Assign $25.00 to ${name}`,
						exact: true
					});
					const ready = await centsIn(page.getByTestId('ready-to-assign'));
					await fromTable.click();
					await expect(bar).toHaveAttribute('aria-valuenow', '100');
					await expect(categoryRow).not.toContainText(/\bFunded\b/);
					await expect(region.getByRole('progressbar', { name: `${name} Target` })).toHaveAttribute(
						'aria-valuenow',
						'100'
					);
					await expect(region).not.toContainText(/\bFunded\b/);
					await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(ready - 2_500);
					await expect(fromTable).toHaveCount(0);
					await expect(region.getByRole('button', { name: 'Assign $25.00' })).toHaveCount(0);
					await expect(nameButton).toBeFocused();
					return ready;
				}
			);

			await step(
				'the funded Target stays Upcoming and keeps its funding after reload',
				async () => {
					await nameButton.click();
					await expect(row).toBeVisible();
					await expect(row).not.toContainText(/\b(Not funded|Funded|No)\b/);
					await expect.poll(assigned).toBe(twentyFiveDollarsMoreThanAssigned);
					await reloadOnceSaved(page);
					await expect.poll(assigned).toBe(twentyFiveDollarsMoreThanAssigned);
					await expect(categoryRow).not.toContainText(/\bFunded\b/);
					await expect
						.poll(() => centsIn(page.getByTestId('ready-to-assign')))
						.toBe(readyBeforeFunding - 2_500);
				}
			);

			const stopTouching = await step(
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
					await expect(upcoming.getByText('Due', { exact: true })).toHaveCount(1);
					const visibleTargets = await upcoming.getByText('Target', { exact: true }).evaluateAll(
						(nodes) =>
							nodes.filter((node) => {
								const style = getComputedStyle(node);
								const rect = node.getBoundingClientRect();
								return style.clipPath !== 'inset(50%)' && rect.width > 1 && rect.height > 1;
							}).length
					);
					expect(visibleTargets).toBe(1);
					const amountPattern = formatCents(twentyFiveDollarsMoreThanAssigned).replace(
						/[.*+?^${}()|[\]\\]/g,
						'\\$&'
					);
					await expect(row.getByRole('button')).toHaveAccessibleName(
						new RegExp(`Target ${amountPattern}$`)
					);
					const ready = await centsIn(page.getByTestId('ready-to-assign'));
					await tap(page, row.getByRole('button'));
					await expect(dialog).toHaveAccessibleName(name);
					await expect(dialog.getByRole('progressbar', { name: `${name} Target` })).toHaveAttribute(
						'aria-valuenow',
						'100'
					);
					await expect(dialog).not.toContainText(/\bFunded\b/);
					await expect(month).toHaveAccessibleName(dueMonth ?? '');
					await expect(dialog.getByRole('textbox', { name: 'Assigned this month' })).toHaveValue(
						typed(twentyFiveDollarsMoreThanAssigned)
					);
					await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(ready);
					return stopTouching;
				}
			);

			await step('a hidden Target remains reachable from Upcoming after hiding', async () => {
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
			});
			await page.goto('about:blank');
			await stopTouching();

			await step('a missed dated goal stays overdue until its group is funded', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await openBudget(page);
				const ready = await centsIn(page.getByTestId('ready-to-assign'));
				const yesterday = addDays(localToday(), -1);
				const vacation = page.getByRole('button', { name: 'Vacation', exact: true });
				await vacation.click();
				const detail = page.getByRole('complementary', { name: 'Vacation', exact: true });
				await detail.getByRole('button', { name: 'Add Target' }).click();
				await dialog.getByLabel('By date', { exact: true }).check();
				await targetAmount.fill('500.00');
				await dialog.getByLabel('Available by').fill(yesterday);
				await dialog.getByRole('button', { name: 'Save' }).click();
				await expect(detail).toContainText('Goal: $500.00');
				await expect(
					detail.getByRole('progressbar', { name: /This month's funding/ })
				).toHaveAttribute('aria-valuenow', '75');
				await vacation.click();
				const overdue = upcoming.getByRole('listitem').filter({ hasText: 'Vacation' });
				await expect(overdue).toContainText('Overdue');
				await expect(overdue.locator('time')).toHaveAttribute('datetime', yesterday);
				await overdue.getByRole('button').click();
				await expect(detail).toBeFocused();
				await expect(detail.getByRole('button', { name: 'Assign $50.00' })).toBeVisible();

				await page.getByRole('button', { name: 'Gifts', exact: true }).click();
				await page.getByRole('button', { name: 'Add Target' }).click();
				await targetAmount.fill('75.00');
				await dialog.getByLabel('Set aside the amount', { exact: true }).check();
				await dialog.getByRole('button', { name: 'Save' }).click();
				await expect(dialog).toBeHidden();
				await page.getByRole('button', { name: 'Savings Goals actions' }).click();
				await page.getByRole('menuitem', { name: 'Fund targets…' }).click();
				await expect(dialog.getByRole('definition')).toHaveText([
					formatMonth(monthOf(localToday())),
					'$50.00',
					'$25.00',
					'$75.00',
					formatCents(ready - 7500)
				]);
				await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(ready);
				await dialog.getByRole('button', { name: 'Fund targets' }).click();
				await expect(dialog).toBeHidden();
				await reloadOnceSaved(page);
				await expect(page.getByLabel('Assigned for Vacation')).toHaveValue('200.00');
				await expect(page.getByLabel('Assigned for Gifts')).toHaveValue('75.00');
				await expect(overdue).toHaveCount(0);
				await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(ready - 7500);
			});
		}
	}
} satisfies Record<string, Journey>;
