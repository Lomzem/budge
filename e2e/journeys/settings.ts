import { expect, type Locator, type Page } from '@playwright/test';

import {
	addDays,
	dayOfMonth,
	formatDate,
	formatMonth,
	localToday,
	monthOf
} from '../../src/lib/shared/domain/date';
import {
	centsIn,
	chooseBankFile,
	expectClearOf,
	expectNothingPastTheRightEdge,
	openAccount,
	openImport,
	openBudget,
	typed,
	reloadOnceSaved,
	type Journey
} from './journey';

function inventedCapitalOneCheckingCsv(rows: { date: string; description: string }[]) {
	return [
		'Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance',
		...rows.map(({ date, description }) => {
			const [year, month, day] = date.split('-');
			return `0000,${description},${month ?? ''}/${day ?? ''}/${year ?? ''},Debit,12.00,100.00`;
		})
	].join('\n');
}

function cutoverRegion(page: Page) {
	return page.getByRole('group', { name: 'Cutover date', exact: true });
}

async function expectCutover(page: Page, date: string) {
	await expect(cutoverRegion(page).locator(`time[datetime="${date}"]`)).toBeVisible();
}

function previewDialog(page: Page, date: string) {
	return page.getByRole('dialog', { name: `Start on ${formatDate(date)}` });
}

function cellsOf(preview: Locator, account: string) {
	return preview
		.getByRole('region', { name: 'Starting Balances' })
		.getByRole('row', { name: new RegExp(`^${account} `) })
		.getByRole('cell');
}

async function saveCutover(page: Page, date: string) {
	const region = cutoverRegion(page);
	await region.getByLabel('Cutover date').fill(date);
	await region.getByRole('button', { name: 'Save' }).click();
}

export const settings = {
	start: {
		title:
			'the Budget and the Bank page propose the first of the local month, not the UTC one, on each side of a month boundary, and a file import starts there',
		fixture: 'empty-budget',
		run: async (page, { step }) => {
			const octobersLastLocalMinuteButNovemberInUtc = new Date('2026-11-01T06:59:00Z');
			const novembersFirstLocalMinute = new Date('2026-11-01T07:01:00Z');
			const region = cutoverRegion(page);
			const start = '2026-11-01';

			await step(
				'a minute before the month turns, last month’s first day is proposed',
				async () => {
					await page.clock.setFixedTime(octobersLastLocalMinuteButNovemberInUtc);
					await openBudget(page);
					await expect(region.getByLabel('Cutover date')).toHaveValue('2026-10-01');
				}
			);

			await step(
				'a minute after, the Bank page proposes the new month’s first day and saves it',
				async () => {
					await page.clock.setFixedTime(novembersFirstLocalMinute);
					await page.goto('/bank');
					await expect(region.getByLabel('Cutover date')).toHaveValue(start);
					await region.getByRole('button', { name: 'Save' }).click();
					await expectCutover(page, start);
					await expect(region.getByRole('button', { name: 'Change' })).toBeFocused();
				}
			);

			await step('a bank file into a new Account brings in only rows from the start', async () => {
				await openBudget(page);
				await page.getByRole('main').getByRole('button', { name: 'Add Account' }).click();
				const addAccount = page.getByRole('dialog', { name: 'Add Account' });
				await addAccount.getByLabel('Name').fill('Start Checking');
				await addAccount.getByRole('radio', { name: 'Cash', exact: true }).check();
				await addAccount
					.getByLabel(`Starting balance on ${formatDate(start)}`, {
						exact: true
					})
					.fill('100');
				await addAccount.getByRole('button', { name: 'Add Account' }).click();
				await expect(page.getByRole('heading', { level: 1, name: 'Start Checking' })).toBeVisible();
				await expect(page.getByTestId('account-balance')).toHaveText('$100.00');
				await expect(
					page.getByRole('button', {
						name: `Starting Balance, edit Transaction on ${formatDate(start)}`
					})
				).toBeVisible();
				await expect(
					page.getByRole('checkbox', {
						name: `Cleared: Starting Balance, ${formatDate(start)}`
					})
				).toBeChecked();

				await openImport(page);
				const importing = page.getByRole('dialog', {
					name: 'Import a bank file'
				});
				await chooseBankFile(
					page,
					'checking.csv',
					inventedCapitalOneCheckingCsv([
						{ date: '2026-10-31', description: 'SAMPLE E2E BEFORE START' },
						{ date: start, description: 'SAMPLE E2E ON START' }
					])
				);
				await expect(importing.getByRole('status')).toHaveText(/^1 new, 0 matched, 0 skipped/);
				await expect(importing.getByText('SAMPLE E2E BEFORE START')).toHaveCount(0);
				await importing.getByText('1 file row excluded', { exact: true }).click();
				await expect(importing.getByText('1 before cutover', { exact: true })).toBeVisible();
				await importing.getByRole('button', { name: 'Import 1 row' }).click();
				await expect(importing).toBeHidden();
				await expect(
					page
						.getByRole('navigation', { name: 'Sections', exact: true })
						.getByRole('link', { name: 'Transactions 1 Unapproved' })
				).toBeVisible();
			});

			await step(
				'the saved starting balance funds the Budget, and the imported row survives reload',
				async () => {
					await reloadOnceSaved(page);
					await expect(page.getByRole('button', { name: /^SAMPLE E2E ON START/ })).toBeVisible();
					await expect(page.getByTestId('account-balance')).toHaveText('$88.00');
					await openBudget(page);
					await expect(page.getByTestId('ready-to-assign')).toHaveText('$88.00');
				}
			);

			await step('at 320 px create a card owing $50 on the same saved date', async () => {
				await page.setViewportSize({ width: 320, height: 640 });
				await page
					.getByRole('navigation', { name: 'Sections', exact: true })
					.getByRole('link', { name: /^Transactions/ })
					.click();
				await page.getByRole('button', { name: 'Transactions actions' }).click();
				await page.getByRole('menuitem', { name: 'Add Account' }).click();
				const dialog = page.getByRole('dialog', { name: 'Add Account' });
				await dialog.getByLabel('Name').fill('Start Card');
				await dialog.getByRole('radio', { name: 'Credit card' }).check();
				await dialog.getByLabel(`Amount owed on ${formatDate(start)}`, { exact: true }).fill('50');
				await expectNothingPastTheRightEdge(page);
				await dialog.getByRole('button', { name: 'Add Account' }).click();
				await expect(page.getByRole('heading', { level: 1, name: 'Start Card' })).toBeVisible();
				await expect.poll(() => centsIn(page.getByTestId('account-balance'))).toBe(-5_000);
				await expect(
					page.getByRole('button', {
						name: `Starting Balance, edit Transaction on ${formatDate(start)}`
					})
				).toBeVisible();
				await reloadOnceSaved(page);
				await expect.poll(() => centsIn(page.getByTestId('account-balance'))).toBe(-5_000);
				await page.setViewportSize({ width: 1280, height: 800 });
				await openBudget(page);
				await expect(page.getByTestId('ready-to-assign')).toHaveText('$88.00');
				const payment = page
					.getByRole('rowgroup')
					.filter({ hasText: 'Credit Card Payments' })
					.getByRole('button', { name: 'Start Card', exact: true });
				await expect(payment).toBeVisible();
				await expect(payment).toContainText('Start Card');
			});
		}
	},
	cutover: {
		title:
			'Add Account saves its first cutover date in place, which survives reload and cancel, bounds the months, and moves later through a preview when nothing is dated before',
		fixture: 'empty-budget',
		run: async (page, { step }) => {
			const cutover = addDays(localToday(), -40);
			const dayEarlier = addDays(cutover, -1);
			const region = cutoverRegion(page);

			await step(
				'before a date, there is no Cancel and Add Account has the same date control',
				async () => {
					await openBudget(page);
					await expect(region.getByLabel('Cutover date')).toBeVisible();
					await expect(region.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
					await page
						.getByRole('navigation', { name: 'Accounts', exact: true })
						.getByRole('button', { name: 'Add Account' })
						.click();
					const dialog = page.getByRole('dialog', { name: 'Add Account' });
					await expect(
						dialog.getByRole('group', { name: 'Cutover date', exact: true })
					).toBeVisible();
					await expect(
						dialog.getByRole('group', { name: 'Cutover date' }).getByLabel('Cutover date')
					).toHaveValue(dayOfMonth(monthOf(localToday()), 1));
					await expect(
						dialog.getByRole('group', { name: 'Cutover date' }).getByLabel('Cutover date')
					).toBeFocused();
					await expect(dialog.getByLabel('Name')).toHaveCount(0);
					await page.keyboard.press('Escape');
					await expect(dialog).toBeHidden();
					await expect(
						page
							.getByRole('navigation', { name: 'Accounts', exact: true })
							.getByRole('button', { name: 'Add Account' })
					).toBeFocused();
				}
			);

			const dialog = page.getByRole('dialog', { name: 'Add Account' });
			const add = page.getByRole('main').getByRole('button', { name: 'Add Account' });
			await step('on a 320 px phone, enter the date from Transactions Add Account', async () => {
				await page.setViewportSize({ width: 320, height: 640 });
				await page
					.getByRole('navigation', { name: 'Sections', exact: true })
					.getByRole('link', { name: /^Transactions/ })
					.click();
				await add.click();
				const field = dialog
					.getByRole('group', { name: 'Cutover date' })
					.getByLabel('Cutover date');
				await expect(field).toBeFocused();
				await field.fill(cutover);
				await expectNothingPastTheRightEdge(page);
			});

			await step(
				'Save continues to the account form, with Name focused and the saved date on both balance labels',
				async () => {
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(dialog.getByLabel('Name')).toBeFocused();
					await expect(
						dialog.getByLabel(`Starting balance on ${formatDate(cutover)}`, {
							exact: true
						})
					).toBeVisible();
					await dialog.getByRole('radio', { name: 'Credit card' }).check();
					await expect(
						dialog.getByLabel(`Amount owed on ${formatDate(cutover)}`, {
							exact: true
						})
					).toBeVisible();
					await expectNothingPastTheRightEdge(page);
				}
			);

			await step(
				'Escape closes the form and the first date survives reload in Settings',
				async () => {
					await page.keyboard.press('Escape');
					await expect(dialog).toBeHidden();
					await expect(add).toBeFocused();
					await page.setViewportSize({ width: 1280, height: 800 });
					await openBudget(page);
					await expect(region).toHaveCount(0);
					await page.goto('/settings');
					await expectCutover(page, cutover);
				}
			);

			await step(
				'a change cancelled by button or Escape keeps the date; a saved one moves it',
				async () => {
					await region.getByRole('button', { name: 'Change' }).click();
					await region.getByLabel('Cutover date').fill(dayEarlier);
					await region.getByRole('button', { name: 'Cancel' }).click();
					await expectCutover(page, cutover);
					await region.getByRole('button', { name: 'Change' }).click();
					await region.getByLabel('Cutover date').fill(dayEarlier);
					await page.keyboard.press('Escape');
					await expectCutover(page, cutover);
					await expect(region.getByRole('button', { name: 'Change' })).toBeFocused();
					await region.getByRole('button', { name: 'Change' }).click();
					await saveCutover(page, dayEarlier);
					await expectCutover(page, dayEarlier);
					await reloadOnceSaved(page);
					await expectCutover(page, dayEarlier);
				}
			);

			await step('Previous month stops at the cutover month', async () => {
				await openBudget(page);
				const previous = page.getByRole('button', { name: 'Previous month' });
				const cutoverMonth = page.getByText(formatMonth(monthOf(dayEarlier)), {
					exact: true
				});
				for (let back = 0; back < 3 && !(await cutoverMonth.isVisible()); back++) {
					await previous.click();
				}
				await expect(cutoverMonth).toBeVisible();
				await expect(previous).toBeDisabled();
			});

			await step(
				'a later date with nothing dated before it moves through its preview',
				async () => {
					await page.goto('/settings');
					await region.getByRole('button', { name: 'Change' }).click();
					await saveCutover(page, cutover);
					const preview = previewDialog(page, cutover);
					await expect(preview).toContainText('Balances Unchanged');
					await expect(preview).toContainText('Transactions Unchanged');
					await expect(preview).not.toContainText('Bank imports before');
					await preview.getByRole('button', { name: 'Move cutover date' }).click();
					await expect(preview).toBeHidden();
					await expectCutover(page, cutover);
					await expect(region.getByRole('button', { name: 'Change' })).toBeFocused();
					await reloadOnceSaved(page);
					await expectCutover(page, cutover);
				}
			);

			await step(
				'a date after today with nothing dated before it lists the bank imports it skips',
				async () => {
					const future = addDays(localToday(), 17);
					await region.getByRole('button', { name: 'Change' }).click();
					await saveCutover(page, future);
					const preview = previewDialog(page, future);
					await expect(preview).toContainText(`Bank imports before ${formatDate(future)} Skipped`);
					await expect(preview.getByRole('button', { name: 'Cancel' })).toBeFocused();
					await preview.getByRole('button', { name: 'Cancel' }).click();
					await expect(preview).toBeHidden();
					await page.keyboard.press('Escape');
					await expectCutover(page, cutover);
				}
			);
		}
	},
	'later-start': {
		title:
			'a later cutover date opens a preview of the Starting Balances and budget it would leave; Cancel and Escape change nothing',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const region = cutoverRegion(page);
			const today = localToday();
			const firstOfThisMonth = dayOfMonth(monthOf(today), 1);
			const preview = previewDialog(page, firstOfThisMonth);
			let saved = '';

			await step('a later date opens a readable preview', async () => {
				await page.goto('/settings');
				saved = (await region.locator('time').getAttribute('datetime')) ?? '';
				expect(saved < firstOfThisMonth).toBe(true);
				await region.getByRole('button', { name: 'Change' }).click();
				await saveCutover(page, firstOfThisMonth);
				await expect(preview).toContainText(
					`Cutover date ${formatDate(saved)} → ${formatDate(firstOfThisMonth)}`
				);
				const startingBalances = preview.getByRole('region', {
					name: 'Starting Balances'
				});
				await expect(startingBalances.getByRole('columnheader')).toHaveText([
					'Account',
					'Date',
					'Starting Balance',
					'Folded',
					'Uncleared delta',
					'Reconciled'
				]);
				for (const name of ['Checking', 'Savings', 'Card']) {
					await expect(cellsOf(preview, name).nth(1)).toHaveText(formatDate(firstOfThisMonth));
				}
				await expect(preview.getByRole('button', { name: 'Cancel' })).toBeFocused();
				await expect(cellsOf(preview, 'Checking').nth(2)).toHaveText(
					new RegExp(`\\$[\\d,.]+ Now \\$[\\d,.]+, ${formatDate(saved)}$`)
				);
				const folded = startingBalances
					.getByRole('group')
					.filter({ has: page.getByText(/Checking: \d+ Transactions?$/) });
				await folded.getByText(/Checking: \d+ Transactions?$/).click();
				await expect(folded.getByRole('listitem').first()).toBeVisible();
				const budget = preview.getByRole('region', {
					name: `${formatMonth(monthOf(firstOfThisMonth))} budget`
				});
				await expect(budget.getByRole('row', { name: /^Ready to Assign/ })).toBeVisible();
				await expect(budget).toContainText('Removed assignments $');
				await expect(budget).toContainText(
					`Carryover into ${formatMonth(monthOf(firstOfThisMonth))} None`
				);
			});

			await step(
				'Tab reads the preview top to bottom: Close, the folded Transactions, Cancel, then Move',
				async () => {
					const lists = preview.getByText(/: \d+ Transactions?$/);
					const cancel = preview.getByRole('button', { name: 'Cancel' });
					await cancel.focus();
					await page.keyboard.press('Tab');
					await expect(preview.getByRole('button', { name: 'Move cutover date' })).toBeFocused();
					await page.keyboard.press('Tab');
					await expect(preview.getByRole('button', { name: 'Close' })).toBeFocused();
					await page.keyboard.press('Tab');
					await expect(lists.first()).toBeFocused();
					await cancel.focus();
					await page.keyboard.press('Shift+Tab');
					await expect(lists.last()).toBeFocused();
				}
			);

			await step('halfway down the preview, its Cancel button is wholly on screen', async () => {
				const body = preview.locator('[data-slot="dialog-body"]');
				const scrolledHalfway = await body.evaluate((scroller) => {
					scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
					return scroller.scrollTop > 0;
				});
				expect(scrolledHalfway).toBe(true);
				await expectClearOf(preview.getByRole('button', { name: 'Cancel' }));
			});

			await step('Cancel and Escape close it and keep the date', async () => {
				await preview.getByRole('button', { name: 'Cancel' }).click();
				await expect(preview).toBeHidden();
				await expect(region.getByLabel('Cutover date')).toBeFocused();
				await region.getByRole('button', { name: 'Save' }).click();
				await expect(preview).toBeVisible();
				await page.keyboard.press('Escape');
				await expect(preview).toBeHidden();
				await expect(region.getByLabel('Cutover date')).toBeFocused();
				await region.getByRole('button', { name: 'Save' }).click();
				await page.keyboard.press('Escape');
				await expect(preview).toBeHidden();
				await expect(region.getByLabel('Cutover date')).toBeFocused();
				await page.keyboard.press('Escape');
				await expectCutover(page, saved);
				await reloadOnceSaved(page);
				await expectCutover(page, saved);
			});

			await step('a date after today names the latest date it accepts', async () => {
				const tomorrow = addDays(today, 1);
				await region.getByRole('button', { name: 'Change' }).click();
				await saveCutover(page, tomorrow);
				const unsupported = previewDialog(page, tomorrow);
				await expect(unsupported).toContainText(`Date: up to ${formatDate(today)}`);
				await unsupported.getByRole('button', { name: 'Cancel' }).click();
				await expect(unsupported).toBeHidden();
				await page.keyboard.press('Escape');
				await expectCutover(page, saved);
			});

			await step(
				'on a 320 px phone, the preview with every list open stays within the screen',
				async () => {
					await page.setViewportSize({ width: 320, height: 640 });
					await region.getByRole('button', { name: 'Change' }).click();
					await saveCutover(page, firstOfThisMonth);
					await expect(preview).toBeVisible();
					const lists = preview.locator('details');
					await expect(lists.first()).toBeVisible();
					for (const list of await lists.all()) {
						await list.locator('summary').click();
						await expect(list).toHaveAttribute('open', '');
					}
					await expectNothingPastTheRightEdge(page);
					await preview.getByRole('button', { name: 'Cancel' }).click();
					await page.keyboard.press('Escape');
					await expectCutover(page, saved);
				}
			);
		}
	},
	'later-move': {
		title:
			'confirming a later cutover date with Reconciled history needs its unlock and folds the history in, on desktop and on 320 and 390 px phones',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const region = cutoverRegion(page);
			const firstOfThisMonth = dayOfMonth(monthOf(localToday()), 1);
			const firstOfLastMonth = dayOfMonth(monthOf(addDays(firstOfThisMonth, -1)), 1);
			const preview = previewDialog(page, firstOfThisMonth);
			let saved = '';

			await step('reconcile Card and leave one earlier Checking row uncleared', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await page.goto('/');
				await openAccount(page, 'Card');
				await page.getByRole('button', { name: 'Reconcile', exact: true }).click();
				const reconcile = page.getByRole('dialog');
				const cleared = reconcile.getByTestId('cleared-balance');
				await expect(cleared).toHaveText(/\$/);
				const owed = await centsIn(cleared);
				await reconcile.getByLabel('Bank amount owed').fill(typed(owed));
				await reconcile.getByRole('button', { name: 'Reconcile', exact: true }).click();
				await expect(reconcile).toBeHidden();
				await openAccount(page, 'Checking');
				const earlier = page
					.getByRole('checkbox', {
						name: new RegExp(`^Cleared: .+, ${formatDate(firstOfLastMonth)}$`)
					})
					.first();
				await earlier.click();
				await expect(earlier).not.toBeChecked();
			});

			await step('the preview shows the uncleared delta and asks for the unlock', async () => {
				await page.goto('/settings');
				saved = (await region.locator('time').getAttribute('datetime')) ?? '';
				await region.getByRole('button', { name: 'Change' }).click();
				await saveCutover(page, firstOfThisMonth);
				const unclearedDelta = await centsIn(cellsOf(preview, 'Checking').nth(4));
				expect(unclearedDelta).not.toBe(0);
				const reconciled = await cellsOf(preview, 'Card').nth(5).textContent();
				expect(Number(reconciled)).toBeGreaterThan(0);
				const move = preview.getByRole('button', {
					name: 'Move cutover date'
				});
				await expect(move).toBeDisabled();
				const unlock = preview.getByRole('checkbox', {
					name: 'Unlock Reconciled history'
				});
				await expect(unlock).toHaveAccessibleDescription(
					`Reconciled → Cleared: ${reconciled ?? ''}`
				);
				await unlock.focus();
				await page.keyboard.press('Space');
				await expect(unlock).toBeChecked();
				await expect(move).toBeEnabled();
			});

			for (const width of [320, 390]) {
				await step(
					`on a ${String(width)} px phone, the unlock and Move cutover date stay clear of the dialog's header`,
					async () => {
						await page.setViewportSize({ width, height: 640 });
						await page.goto('/settings');
						await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
						const pinned = preview.locator('[data-slot="dialog-bar"]');
						const unlock = preview.getByRole('checkbox', {
							name: 'Unlock Reconciled history'
						});
						const move = preview.getByRole('button', {
							name: 'Move cutover date'
						});
						await region.getByRole('button', { name: 'Change' }).click();
						await saveCutover(page, firstOfThisMonth);
						await expectNothingPastTheRightEdge(page);
						for (const control of [unlock, move]) {
							await control.scrollIntoViewIfNeeded();
							await expectClearOf(control, pinned);
						}
						if (width === 320) {
							await page.keyboard.press('Escape');
							await expect(preview).toBeHidden();
							return;
						}
						await unlock.check();
						await move.click();
						await expect(preview).toBeHidden();
						await expectNothingPastTheRightEdge(page);
					}
				);
			}

			await step('the move folds the history in, and a reload keeps it', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await expectCutover(page, firstOfThisMonth);
				expect(saved).not.toBe(firstOfThisMonth);
				await reloadOnceSaved(page);
				await expectCutover(page, firstOfThisMonth);
				await openAccount(page, 'Checking');
				await expect(
					page.getByRole('checkbox', {
						name: new RegExp(`^Cleared: .+, ${formatDate(firstOfLastMonth)}$`)
					})
				).toHaveCount(0);
			});
		}
	}
} satisfies Record<string, Journey>;
