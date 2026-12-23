import { expect, type Locator, type Page } from '@playwright/test';

import { localIsoDate } from '../../src/lib/shared/domain/date';
import { formatCents } from '../../src/lib/shared/domain/money';
import { failFirstCallTo, holdRequestTo, holdResponseTo, pausableSync } from '../heldResponse';
import { withCleanup } from '../../scripts/local/cleanup';
import {
	cents,
	centsIn,
	choose,
	expectClearOf,
	expectEveryAmountShownInFull,
	expectNothingPastTheRightEdge,
	expectTapTargetHeight,
	openBudget,
	tap,
	typed,
	useATouchScreen,
	reloadOnceSaved,
	type Journey
} from './journey';
import { assignedCell, keypadOn } from './keypad';

function monthOf(monthsFromNow: number) {
	const today = new Date();
	return new Date(today.getFullYear(), today.getMonth() + monthsFromNow, 1);
}

interface StaleMonthWatch {
	sawStaleMonth?: boolean;
}

function watchForAStaleMonth() {
	const watch = window as unknown as StaleMonthWatch;
	watch.sawStaleMonth = false;
	new MutationObserver(() => {
		if (document.querySelector('[aria-busy="true"]')) watch.sawStaleMonth = true;
	}).observe(document, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ['aria-busy']
	});
}

function sawAStaleMonth() {
	return (window as unknown as StaleMonthWatch).sawStaleMonth === true;
}

function monthName(monthsFromNow: number) {
	return monthOf(monthsFromNow).toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

async function expectFourCategoriesAboveTabs(page: Page) {
	await page.evaluate(() => document.fonts.ready.then(() => undefined));
	const tabs = page.getByRole('navigation', { name: 'Sections', exact: true });
	const categories = page.getByRole('row').filter({ has: page.getByLabel(/^Assigned for /) });
	for (let i = 0; i < 4; i++) await expectClearOf(categories.nth(i), tabs);
}

export const budget = {
	assign: {
		title:
			'editing Assigned inline moves on to the next Category, changes Ready to Assign, and reloads and other months keep it',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const assigned = page.getByRole('textbox', { name: 'Assigned for Groceries', exact: true });
			const diningOut = page.getByRole('textbox', {
				name: 'Assigned for Dining Out',
				exact: true
			});
			const readyToAssign = () => centsIn(page.getByTestId('ready-to-assign'));

			const before = await step('open the Budget', async () => {
				await openBudget(page);
				await expect(page.getByText(monthName(0), { exact: true })).toBeVisible();
				return {
					assigned: cents(await assigned.inputValue()),
					readyToAssign: await readyToAssign()
				};
			});
			const tenDollarsMore = typed(before.assigned + 1_000);

			await step(
				'assign $10 more to Groceries; Enter moves to the next Assigned field',
				async () => {
					await assigned.fill(tenDollarsMore);
					await assigned.press('Enter');
					await expect(diningOut).toBeFocused();
					await expect(assigned).toHaveValue(tenDollarsMore);
					await expect.poll(readyToAssign).toBe(before.readyToAssign - 1_000);
				}
			);

			await step('ArrowUp and ArrowDown move between Assigned fields', async () => {
				await diningOut.press('ArrowUp');
				await expect(assigned).toBeFocused();
				await assigned.press('ArrowDown');
				await expect(diningOut).toBeFocused();
			});

			await step('a reload keeps Assigned and Ready to Assign', async () => {
				await reloadOnceSaved(page);
				await expect(assigned).toHaveValue(tenDollarsMore);
				await expect.poll(readyToAssign).toBe(before.readyToAssign - 1_000);
			});

			await step('Ready to Assign is the same next month', async () => {
				await page.getByRole('button', { name: 'Next month', exact: true }).click();
				await expect(page.getByText(monthName(1), { exact: true })).toBeVisible();
				await expect.poll(readyToAssign).toBe(before.readyToAssign - 1_000);
			});

			await step('back in this month, Groceries keeps its Assigned', async () => {
				await page.getByRole('button', { name: 'Previous month', exact: true }).click();
				await expect(page.getByText(monthName(0), { exact: true })).toBeVisible();
				await expect(assigned).toHaveValue(tenDollarsMore);
			});

			await step(
				'on a 390 px phone an unreadable Assigned shows its hint under the field, clear of the next Category and the tab bar',
				async () => {
					await page.setViewportSize({ width: 390, height: 844 });
					await assigned.fill('abc');
					await assigned.press('Enter');
					const hint = page.getByText('Format: 120.00, 100+20, +5');
					const tabs = page.getByRole('navigation', { name: 'Sections', exact: true });
					await expectClearOf(hint, page.getByRole('row').filter({ has: diningOut }), tabs);
					await diningOut.scrollIntoViewIfNeeded();
					await expectClearOf(diningOut, hint, tabs);
					await assigned.press('Escape');
					await expect(hint).toHaveCount(0);
					await expect(assigned).toHaveValue(tenDollarsMore);
					await page.setViewportSize({ width: 1280, height: 800 });
				}
			);

			await step(
				'a negative Assigned stays put when the field is only focused, left, or Escaped',
				async () => {
					await assigned.fill('0-20');
					await assigned.press('Enter');
					await expect(assigned).toHaveValue(typed(-2_000));
					const settled = before.readyToAssign + before.assigned + 2_000;
					await expect.poll(readyToAssign).toBe(settled);
					await assigned.focus();
					await assigned.blur();
					await assigned.focus();
					await assigned.press('Escape');
					await assigned.blur();
					await expect(assigned).toHaveValue(typed(-2_000));
					await reloadOnceSaved(page);
					await expect(assigned).toHaveValue(typed(-2_000));
					await expect.poll(readyToAssign).toBe(settled);
				}
			);
			await step('erase the saved negative amount and type a subtraction of $100', async () => {
				await assigned.focus();
				await assigned.press('End');
				for (let i = 0; i < '−20.00'.length; i++) await assigned.press('Backspace');
				await expect(assigned).toHaveValue('');
				await assigned.pressSequentially('-100');
				await assigned.blur();
				await reloadOnceSaved(page);
				await expect(assigned).toHaveValue('−120.00');
			});
			await step('subtract another $100 on the touch calculator', async () => {
				const stop = await useATouchScreen(page);
				await withCleanup(
					async () => {
						const keypad = keypadOn(page);
						const cell = assignedCell(page, 'Groceries');
						await keypad.open(cell);
						await keypad.spell('−100');
						await expect(keypad.expression('−120.00 − 100')).toBeVisible();
						await expect(keypad.result).toHaveText('= −$220.00');
						await tap(page, keypad.key('Done'));
						await reloadOnceSaved(page);
						await expect(cell).toHaveText('−220.00');
					},
					async () => {
						await stop();
					}
				);
			});
		}
	},
	'assign-back': {
		title:
			'putting Assigned back while the first save is still on its way saves the amount typed last without shifting the next row',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const saving = await holdResponseTo(page, 'budget/functions:setAssigned');
			const assigned = page.getByRole('textbox', { name: 'Assigned for Groceries', exact: true });
			const diningOut = page.getByRole('textbox', {
				name: 'Assigned for Dining Out',
				exact: true
			});
			const documentY = (field: Locator) =>
				field.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
			const readyToAssign = () => centsIn(page.getByTestId('ready-to-assign'));

			const before = await step('open the Budget', async () => {
				await openBudget(page);
				await diningOut.scrollIntoViewIfNeeded();
				return {
					assigned: await assigned.inputValue(),
					readyToAssign: await readyToAssign(),
					diningY: await documentY(diningOut)
				};
			});

			await step(
				'assign $10 more to Groceries and hold the save without shifting Dining Out or showing Last saved totals',
				async () => {
					await assigned.fill(typed(cents(before.assigned) + 1_000));
					await assigned.press('Enter');
					await saving.held;
					await expect(assigned).toHaveAttribute('aria-busy', 'true');
					await expect(diningOut).toBeFocused();
					await expect(page.getByText('Last saved totals')).toHaveCount(0);
					expect(await documentY(diningOut)).toBe(before.diningY);
				}
			);

			await step('type the old amount back while the first save is held', async () => {
				await assigned.focus();
				await expect(assigned).toHaveValue(typed(cents(before.assigned) + 1_000));
				await assigned.fill(before.assigned);
				await assigned.press('Enter');
				saving.release();
			});

			const move = 'budget/functions:moveMoney';
			const save = 'budget/functions:setAssigned';
			const writes = await failFirstCallTo(page, move, save);
			await step(
				'Groceries keeps the old amount and row position, after a reload too',
				async () => {
					await expect(assigned).toHaveValue(before.assigned);
					await expect(assigned).not.toHaveAttribute('aria-busy', 'true');
					await expect.poll(readyToAssign).toBe(before.readyToAssign);
					expect(await documentY(diningOut)).toBe(before.diningY);
					await reloadOnceSaved(page);
					await expect(assigned).toHaveValue(before.assigned);
					await expect.poll(readyToAssign).toBe(before.readyToAssign);
				}
			);
			const inspector = page.getByRole('complementary', { name: 'Groceries', exact: true });
			const keypad = keypadOn(page);
			const cell = assignedCell(page, 'Groceries');
			async function holdAMove() {
				await page.getByRole('button', { name: 'Groceries', exact: true }).click();
				await inspector.getByRole('button', { name: 'Move money' }).click();
				await choose(inspector.getByRole('button', { name: 'From', exact: true }), 'Coffee');
				await inspector.getByLabel('Amount').fill('5.00');
				await inspector.getByLabel('Amount').press('Enter');
				await writes.called(move);
			}
			async function settleTheMove(editing: Locator, amount: Locator) {
				const saves = writes.callsTo(save);
				writes.forward(move);
				await expect(inspector.getByRole('status')).toHaveText('Coffee → Groceries $5.00');
				await expect(editing).toBeFocused();
				await expect(amount).not.toHaveAttribute('aria-busy', 'true');
				expect(writes.callsTo(save)).toBe(saves);
			}
			const stop = await useATouchScreen(page);
			await withCleanup(
				async () => {
					await step(
						'abandon a replacement of queued +20 with 50 after the Move settles',
						async () => {
							await holdAMove();
							await keypad.assign(cell, '+20');
							await expect(cell).toHaveText('+20.00');
							await keypad.open(cell);
							await keypad.spell('50');
							await expect(keypad.expression('50')).toBeVisible();
							await settleTheMove(keypad.dock, cell);
							await expect(keypad.expression('50')).toBeVisible();
							await page.keyboard.press('Escape');
							await expect(keypad.dock).toHaveCount(0);
							await expect(cell).toHaveText(typed(cents(before.assigned) + 500));
							await reloadOnceSaved(page);
							await expect(cell).toHaveText(typed(cents(before.assigned) + 500));
							await expect.poll(readyToAssign).toBe(before.readyToAssign);
						}
					);
					await step('preview and save queued +20 and the new +3 once after the Move', async () => {
						writes.failNext(move);
						await holdAMove();
						await keypad.assign(cell, '+20');
						await expect(cell).toHaveText('+20.00');
						await keypad.open(cell);
						await keypad.spell('+3');
						await settleTheMove(keypad.dock, cell);
						await expect(keypad.expression('+20.00 + 3')).toBeVisible();
						expect(writes.callsTo(save)).toBe(0);
						const total = cents(before.assigned) + 1000 + 2300;
						await expect(keypad.result).toHaveText(`= ${formatCents(total)}`);
						await tap(page, keypad.key('Done'));
						await writes.called(save);
						writes.forward(save);
						await reloadOnceSaved(page);
						expect(writes.callsTo(save)).toBe(1);
						await expect(cell).toHaveText(typed(total));
						await expect.poll(readyToAssign).toBe(before.readyToAssign - 2300);
					});
				},
				async () => {
					await stop();
				}
			);
			await step(
				'clearing the field before typing +3 also applies the queued amount once',
				async () => {
					writes.failNext(move);
					writes.failNext(save);
					await expect(assigned).toBeVisible();
					await holdAMove();
					await assigned.fill('+20');
					await assigned.blur();
					await expect(assigned).toHaveValue('+20.00');
					await assigned.focus();
					await assigned.press('Backspace');
					await expect(assigned).toHaveValue('');
					await assigned.pressSequentially('+3');
					await settleTheMove(assigned, assigned);
					await expect(assigned).toHaveValue('+3');
					const total = cents(before.assigned) + 1500 + 4600;
					await assigned.blur();
					await writes.called(save);
					writes.forward(save);
					await reloadOnceSaved(page);
					expect(writes.callsTo(save)).toBe(2);
					await expect(assigned).toHaveValue(typed(total));
					await expect.poll(readyToAssign).toBe(before.readyToAssign - 4600);
				}
			);
		}
	},
	'assign-relative': {
		title: 'two relative assignments while the first save is held add both amounts',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const saving = await holdResponseTo(page, 'budget/functions:setAssigned');
			const assigned = page.getByRole('textbox', { name: 'Assigned for Groceries' });
			const ready = () => centsIn(page.getByTestId('ready-to-assign'));
			const cells = page.getByRole('row').filter({ has: assigned }).getByRole('cell');
			const group = page
				.getByRole('row')
				.filter({
					has: page.getByRole('button', { name: 'Everyday', exact: true })
				})
				.getByRole('cell');
			const groupAssigned = async () =>
				cents(/−?\$[\d,]+\.\d{2}/.exec(await group.first().innerText())?.[0] ?? '');
			const before = await step('read the saved Budget', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await openBudget(page);
				return {
					assigned: cents(await assigned.inputValue()),
					ready: await ready(),
					available: await centsIn(cells.last()),
					group: await groupAssigned()
				};
			});
			await step('add $5 twice before the first save returns', async () => {
				await assigned.fill('+5');
				await assigned.press('Enter');
				await saving.held;
				await expect(assigned).toHaveValue(typed(before.assigned + 500));
				await assigned.fill('+5');
				await assigned.press('Enter');
				await expect(assigned).toHaveValue(typed(before.assigned + 1000));
				await expect(page.getByText('Last saved totals')).toHaveCount(0);
				await expect(assigned).toHaveAttribute('aria-busy', 'true');
				await expect.poll(ready).toBe(before.ready);
				saving.landEarliest();
				await expect.poll(ready).not.toBe(before.ready);
				await expect(assigned).toHaveValue(typed(before.assigned + 1000));
				await expect(assigned).toHaveAttribute('aria-busy', 'true');
				await assigned.fill('+5');
				saving.release();
			});
			await step('both additions affect the complete Budget and persist', async () => {
				await expect.poll(ready).toBe(before.ready - 1000);
				await expect.poll(() => centsIn(cells.last())).toBe(before.available + 1000);
				await expect.poll(groupAssigned).toBe(before.group + 1000);
				await expect(assigned).toHaveValue('+5');
				await assigned.press('Escape');
				await expect(assigned).not.toHaveAttribute('aria-busy', 'true');
				await expect(page.getByText('Last saved totals')).toHaveCount(0);
				await reloadOnceSaved(page);
				await expect(assigned).toHaveValue(typed(before.assigned + 1000));
				await expect.poll(ready).toBe(before.ready - 1000);
				await page.getByRole('button', { name: 'Next month', exact: true }).click();
				await expect(assigned).toHaveValue(typed(0));
				await expect.poll(() => centsIn(cells.last())).toBe(before.available + 1000);
			});
			await step(
				'assigning to a card-funded deficit reduces the waiting amount, not Payment Available',
				async () => {
					await page.getByRole('button', { name: 'Previous month', exact: true }).click();
					const dining = page.getByRole('textbox', { name: 'Assigned for Dining Out' });
					const cardName = page.getByRole('button', { name: 'Card', exact: true });
					const card = page.getByRole('row').filter({ has: cardName });
					const waiting = page
						.getByRole('complementary', { name: 'Card', exact: true })
						.getByRole('button', { name: /^Waiting on Dining Out/ });
					await expect(card.getByText('Unfunded debt', { exact: true })).toBeVisible();
					await cardName.click();
					const beforeWaiting = cents(/\$[\d,]+\.\d{2}/.exec(await waiting.innerText())?.[0] ?? '');
					const payment = await centsIn(card.getByRole('cell').last());
					const readyBefore = await ready();
					await dining.fill('+10');
					await dining.press('Enter');
					await expect(waiting).toHaveAccessibleName(
						`Waiting on Dining Out ${formatCents(beforeWaiting - 1000)}`
					);
					await expect.poll(() => centsIn(card.getByRole('cell').last())).toBe(payment);
					await expect.poll(ready).toBe(readyBefore - 1000);
					await reloadOnceSaved(page);
					await cardName.click();
					await expect(waiting).toHaveAccessibleName(
						`Waiting on Dining Out ${formatCents(beforeWaiting - 1000)}`
					);
					await expect.poll(ready).toBe(readyBefore - 1000);
				}
			);
		}
	},
	'assign-refusal': {
		title:
			'a refused assignment keeps the attempted amount in its month, shares it with the phone inspector, permits retry or touch restore, and clears when the inspector updates the Category',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const refusal = await failFirstCallTo(page, 'budget/functions:setAssigned');
			const assigned = page.getByRole('textbox', { name: 'Assigned for Groceries' });
			const groceriesRow = page.getByRole('row').filter({ has: assigned });
			const ready = () => centsIn(page.getByTestId('ready-to-assign'));
			const before = await step('read the saved amount', async () => {
				await openBudget(page);
				return { assigned: cents(await assigned.inputValue()), ready: await ready() };
			});
			await step('the save is refused after focus has moved', async () => {
				await assigned.fill('+5');
				await assigned.press('Enter');
				await refusal.called('budget/functions:setAssigned');
				refusal.failWithServerError('budget/functions:setAssigned');
				await expect(assigned).toHaveAttribute('aria-invalid', 'true');
				await expect(groceriesRow.getByRole('alert')).toHaveText('Not saved');
				await expect(page.getByText('Last saved totals')).toBeVisible();
				await expect(assigned).toHaveValue(typed(before.assigned + 500));
				await expect.poll(ready).toBe(before.ready);
			});
			await step('the refusal is scoped to its month and can be retried', async () => {
				await page.getByRole('button', { name: 'Next month', exact: true }).click();
				await expect(assigned).toHaveValue(typed(0));
				await expect(assigned).not.toHaveAttribute('aria-invalid', 'true');
				await expect(page.getByText('Last saved totals')).toHaveCount(0);
				await page.getByRole('button', { name: 'Previous month', exact: true }).click();
				await expect(assigned).toHaveAttribute('aria-invalid', 'true');
				await expect(assigned).toHaveValue(typed(before.assigned + 500));
				await expect(page.getByText('Last saved totals')).toBeVisible();
				await groceriesRow
					.getByRole('button', { name: 'Retry Assigned for Groceries', exact: true })
					.click();
				await expect(page.getByText('Last saved totals')).toHaveCount(0);
				await expect.poll(ready).toBe(before.ready - 500);
				await reloadOnceSaved(page);
				await expect(assigned).toHaveValue(typed(before.assigned + 500));
				await expect(assigned).not.toHaveAttribute('aria-invalid', 'true');
				await expect.poll(ready).toBe(before.ready - 500);
			});
			await step(
				'on a phone, a refused table assignment shows in the inspector and retrying it there updates the table',
				async () => {
					const phoneRefusal = await failFirstCallTo(page, 'budget/functions:setAssigned');
					await page.setViewportSize({ width: 320, height: 640 });
					await reloadOnceSaved(page);
					await assigned.fill('+10');
					await assigned.press('Enter');
					await phoneRefusal.called('budget/functions:setAssigned');
					phoneRefusal.failWithServerError('budget/functions:setAssigned');
					await expect(assigned).toHaveAttribute('aria-invalid', 'true');
					await expect(groceriesRow.getByRole('alert')).toHaveText('Not saved');
					await expect(assigned).toHaveValue(typed(before.assigned + 1_500));
					await page.getByRole('button', { name: 'Groceries', exact: true }).click();
					const inspector = page.getByRole('dialog', { name: 'Groceries', exact: true });
					const inspectorAssigned = inspector.getByRole('textbox', {
						name: 'Assigned this month',
						exact: true
					});
					await expect(inspectorAssigned).toHaveValue(typed(before.assigned + 1_500));
					await expect(inspectorAssigned).toHaveAttribute('aria-invalid', 'true');
					await expect(inspector.getByRole('alert')).toHaveText('Not saved');
					await inspector
						.getByRole('button', { name: 'Retry Assigned this month', exact: true })
						.click();
					await expect(inspectorAssigned).not.toHaveAttribute('aria-invalid', 'true');
					await expect(inspector.getByRole('alert')).toHaveCount(0);
					await inspector.getByRole('button', { name: 'Close Groceries', exact: true }).click();
					await expect(assigned).toHaveValue(typed(before.assigned + 1_500));
					await expect(assigned).not.toHaveAttribute('aria-invalid', 'true');
					await expect.poll(ready).toBe(before.ready - 1_500);
					await reloadOnceSaved(page);
					await expect(assigned).toHaveValue(typed(before.assigned + 1_500));
					await expect.poll(ready).toBe(before.ready - 1_500);
				}
			);
			const savedAmount = before.assigned + 1_500;
			const savedReady = before.ready - 1_500;
			await page.goto('about:blank');
			await page.setViewportSize({ width: 320, height: 640 });
			const stopTouching = await useATouchScreen(page);
			await withCleanup(
				async () => {
					await step(
						'on a 320 px touch screen, Restore puts back the saved amount in table and inspector without saving',
						async () => {
							const restoreRefusal = await failFirstCallTo(page, 'budget/functions:setAssigned');
							const cell = assignedCell(page, 'Groceries');
							const groceriesRow = page.getByRole('row').filter({ has: cell });
							const keypad = keypadOn(page);
							const refusedAmount = typed(savedAmount + 1_000);
							await openBudget(page);
							await keypad.assign(cell, '+10');
							await restoreRefusal.called('budget/functions:setAssigned');
							expect(restoreRefusal.callsTo('budget/functions:setAssigned')).toBe(1);
							restoreRefusal.failWithServerError('budget/functions:setAssigned');
							const tableRetry = groceriesRow.getByRole('button', {
								name: 'Retry Assigned for Groceries',
								exact: true
							});
							const tableRestore = groceriesRow.getByRole('button', {
								name: 'Restore Assigned for Groceries',
								exact: true
							});
							await expect(tableRetry).toBeVisible();
							await expect(tableRestore).toBeVisible();
							await expect(cell).toHaveAccessibleDescription(`${refusedAmount} Not saved`);
							await keypad.open(cell);
							await expect(keypad.result).toHaveText('Not saved');
							await expect(keypad.key('Retry')).toBeVisible();
							await tap(page, keypad.key('Cancel'));
							await expect(keypad.dock).toHaveCount(0);
							await expect(cell).toHaveAccessibleDescription(`${refusedAmount} Not saved`);
							expect((await tableRetry.boundingBox())?.height).toBeGreaterThanOrEqual(44);
							expect((await tableRestore.boundingBox())?.height).toBeGreaterThanOrEqual(44);
							await expectTapTargetHeight(tableRetry, 44);
							await expectTapTargetHeight(tableRestore, 44);
							await expectNothingPastTheRightEdge(page);

							await tap(page, page.getByRole('button', { name: 'Groceries', exact: true }));
							const inspector = page.getByRole('dialog', { name: 'Groceries', exact: true });
							const inspectorRestore = inspector.getByRole('button', {
								name: 'Restore Assigned this month',
								exact: true
							});
							await expect(inspectorRestore).toBeVisible();
							await expect
								.poll(async () => (await inspectorRestore.boundingBox())?.height ?? 0)
								.toBeGreaterThanOrEqual(44);
							await expectNothingPastTheRightEdge(page);
							await tap(
								page,
								inspector.getByRole('button', { name: 'Close Groceries', exact: true })
							);
							await expect(inspector).toBeHidden();
							await expect(
								page.getByRole('button', { name: 'Groceries', exact: true })
							).toBeFocused();

							await keypad.open(cell);
							await keypad.spell('99');
							await expect(keypad.expression('99')).toBeVisible();
							await tableRestore.evaluate((button) => {
								button.scrollIntoView({ block: 'nearest' });
							});
							await tap(page, tableRestore);
							await expect(keypad.dock).toHaveCount(0);
							await expect(cell).toBeFocused();
							await expect(cell).toHaveText(typed(savedAmount));
							await expect(cell).not.toHaveAttribute('aria-busy', 'true');
							await expect(cell).toHaveAccessibleDescription(typed(savedAmount));
							await expect(groceriesRow.getByRole('alert')).toHaveCount(0);
							await expect(page.getByText('Last saved totals')).toHaveCount(0);
							await expect.poll(ready).toBe(savedReady);
							expect(restoreRefusal.callsTo('budget/functions:setAssigned')).toBe(1);

							await tap(page, page.getByRole('button', { name: 'Groceries', exact: true }));
							const inspectorAssigned = inspector.getByRole('button', {
								name: 'Assigned this month',
								exact: true
							});
							await expect(inspectorAssigned).toHaveText(typed(savedAmount));
							await expect(inspectorAssigned).toHaveAccessibleDescription(typed(savedAmount));
							await tap(
								page,
								inspector.getByRole('button', { name: 'Close Groceries', exact: true })
							);
							await expect(inspector).toBeHidden();
							expect(restoreRefusal.callsTo('budget/functions:setAssigned')).toBe(1);

							await reloadOnceSaved(page);
							await expect(cell).toHaveText(typed(savedAmount));
							await expect.poll(ready).toBe(savedReady);
						}
					);
				},
				async () => {
					await page.goto('about:blank');
					await stopTouching();
				}
			);
			await step(
				'moving money into the Category from the inspector clears its refused assignment',
				async () => {
					const moveRefusal = await failFirstCallTo(page, 'budget/functions:setAssigned');
					await page.setViewportSize({ width: 1280, height: 800 });
					await openBudget(page);
					await assigned.fill('+15');
					await assigned.press('Enter');
					await moveRefusal.called('budget/functions:setAssigned');
					moveRefusal.failWithServerError('budget/functions:setAssigned');
					await expect(assigned).toHaveAttribute('aria-invalid', 'true');
					await expect(page.getByText('Last saved totals')).toBeVisible();
					await page.getByRole('button', { name: 'Groceries', exact: true }).click();
					const inspector = page.getByRole('complementary', { name: 'Groceries', exact: true });
					await inspector.getByRole('button', { name: 'Move money' }).click();
					await choose(inspector.getByRole('button', { name: 'From', exact: true }), 'Coffee');
					await inspector.getByLabel('Amount').fill('5.00');
					await inspector.getByLabel('Amount').press('Enter');
					await expect(inspector.getByRole('status')).toHaveText('Coffee → Groceries $5.00');
					await expect(assigned).toHaveValue(typed(savedAmount + 500));
					await expect(assigned).not.toHaveAttribute('aria-invalid', 'true');
					await expect(groceriesRow.getByRole('alert')).toHaveCount(0);
					await expect(page.getByText('Last saved totals')).toHaveCount(0);
					await reloadOnceSaved(page);
					await expect(assigned).toHaveValue(typed(savedAmount + 500));
				}
			);
			await step(
				'chained relative Assigned edits typed during a held inspector Move compose and save on top of the Move',
				async () => {
					const coffeeAssigned = page.getByRole('textbox', { name: 'Assigned for Coffee' });
					const moving = await holdRequestTo(page, 'budget/functions:moveMoney');
					await reloadOnceSaved(page);
					const beforeGroceries = cents(await assigned.inputValue());
					const beforeCoffee = cents(await coffeeAssigned.inputValue());
					const beforeReady = await ready();
					await page.getByRole('button', { name: 'Groceries', exact: true }).click();
					const inspector = page.getByRole('complementary', { name: 'Groceries', exact: true });
					const inspectorAssigned = inspector.locator('dt:has-text("Assigned this month") + dd');
					await inspector.getByRole('button', { name: 'Move money' }).click();
					await choose(inspector.getByRole('button', { name: 'From', exact: true }), 'Coffee');
					await inspector.getByLabel('Amount').fill('5.00');
					await inspector.getByLabel('Amount').press('Enter');
					await moving.held;
					await expect(assigned).toHaveAttribute('aria-busy', 'true');
					await assigned.fill('+7');
					await assigned.press('Enter');
					await expect(assigned).toHaveAttribute('aria-busy', 'true');
					await expect(assigned).toHaveValue('+7.00');
					await assigned.fill('+3');
					await assigned.press('Enter');
					await expect(assigned).toHaveAttribute('aria-busy', 'true');
					await expect(assigned).toHaveValue('+10.00');
					await assigned.click();
					await assigned.press('End');
					await assigned.pressSequentially('+1');
					await assigned.press('Enter');
					await expect(assigned).toHaveAttribute('aria-busy', 'true');
					await expect(assigned).toHaveValue('+11.00');
					await assigned.click();
					await assigned.press('End');
					await assigned.pressSequentially('+1');
					await expect(assigned).toHaveValue('+11.00+1');
					moving.release();
					await expect(inspectorAssigned).toHaveText(formatCents(beforeGroceries + 500));
					await expect(assigned).not.toHaveAttribute('aria-busy', 'true');
					await expect(assigned).toHaveValue('+11.00+1');
					await assigned.press('Enter');
					await expect(assigned).not.toHaveAttribute('aria-busy', 'true');
					await expect(assigned).toHaveValue(typed(beforeGroceries + 1_700));
					await expect(inspectorAssigned).toHaveText(formatCents(beforeGroceries + 1_700));
					await expect(coffeeAssigned).toHaveValue(typed(beforeCoffee - 500));
					await expect.poll(ready).toBe(beforeReady - 1_200);
					await reloadOnceSaved(page);
					await expect(assigned).toHaveValue(typed(beforeGroceries + 1_700));
					await expect(coffeeAssigned).toHaveValue(typed(beforeCoffee - 500));
					await expect.poll(ready).toBe(beforeReady - 1_200);
				}
			);
			await step(
				'switching months before a held Move settles still applies a queued relative Assigned edit to the post-Move amount',
				async () => {
					const coffeeAssigned = page.getByRole('textbox', { name: 'Assigned for Coffee' });
					const moving = await holdRequestTo(page, 'budget/functions:moveMoney');
					await reloadOnceSaved(page);
					const beforeGroceries = cents(await assigned.inputValue());
					const beforeCoffee = cents(await coffeeAssigned.inputValue());
					const beforeReady = await ready();
					await page.getByRole('button', { name: 'Groceries', exact: true }).click();
					const inspector = page.getByRole('complementary', { name: 'Groceries', exact: true });
					await inspector.getByRole('button', { name: 'Move money' }).click();
					await choose(inspector.getByRole('button', { name: 'From', exact: true }), 'Coffee');
					await inspector.getByLabel('Amount').fill('5.00');
					await inspector.getByLabel('Amount').press('Enter');
					await moving.held;
					await assigned.fill('+7');
					await assigned.press('Enter');
					await expect(assigned).toHaveValue('+7.00');
					await page.getByRole('button', { name: 'Next month', exact: true }).click();
					await expect(assigned).toHaveValue('0.00');
					moving.release();
					await expect.poll(ready).toBe(beforeReady - 700);
					await page.getByRole('button', { name: 'Previous month', exact: true }).click();
					await expect(assigned).toHaveValue(typed(beforeGroceries + 1_200));
					await expect(coffeeAssigned).toHaveValue(typed(beforeCoffee - 500));
					await expect.poll(ready).toBe(beforeReady - 700);
					await reloadOnceSaved(page);
					await expect(assigned).toHaveValue(typed(beforeGroceries + 1_200));
					await expect(coffeeAssigned).toHaveValue(typed(beforeCoffee - 500));
					await expect.poll(ready).toBe(beforeReady - 700);
				}
			);
		}
	},
	'needs-you': {
		title: 'each To review item leads to its work: a filtered register or the overspent Category',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const toReview = page.getByRole('region', { name: 'To review', exact: true });
			const rows = page.getByRole('table').getByRole('button', { name: /edit Transaction on/ });
			const chosen = (label: string) =>
				page
					.getByRole('search', { name: 'Search and filter Transactions' })
					.getByLabel(label, { exact: true });

			await step('the first item is painted on screen, not only present in the page', async () => {
				await openBudget(page);
				const first = toReview.getByRole('listitem').first();
				await expect(first).toBeVisible();
				const clip = await first.boundingBox();
				if (clip === null) throw new Error('The first To review item has no box.');
				const painted = await page.screenshot({ clip });
				await first.evaluate((item) => {
					item.style.visibility = 'hidden';
				});
				const blank = await page.screenshot({ clip });
				await first.evaluate((item) => {
					item.style.visibility = '';
				});
				expect(painted.equals(blank)).toBe(false);
			});

			for (const [filter, option] of [
				['Category', 'Uncategorized'],
				['Status', 'Unapproved']
			] as const) {
				await step(`${option} opens the register already narrowed to ${option}`, async () => {
					await openBudget(page);
					const chip = toReview.getByRole('link', { name: new RegExp(`^\\d+ ${option}$`) });
					const count = Number.parseInt((await chip.textContent()) ?? '', 10);
					expect(count).toBeGreaterThan(0);
					await chip.click();
					await expect(
						page.getByRole('heading', { level: 1, name: 'Transactions', exact: true })
					).toBeVisible();
					await expect(chosen(filter)).toHaveText(option);
					await expect(rows).toHaveCount(count);
					await expect(
						page.getByText(`${String(count)} ${option} Transactions`, { exact: true })
					).toBeVisible();
				});
			}

			await step(
				'Activity links in the table and inspector open the viewed month for Dining Out',
				async () => {
					await openBudget(page);
					await page.getByRole('button', { name: 'Previous month', exact: true }).click();
					await expect(page.getByText(monthName(-1), { exact: true })).toBeVisible();
					const tableLink = page
						.getByRole('table')
						.getByRole('link', { name: /^Activity for Dining Out/ });
					await expect(tableLink).toHaveAttribute(
						'href',
						new RegExp('from=' + localIsoDate(monthOf(-1)))
					);
					const path = await tableLink.getAttribute('href');
					await page.getByRole('button', { name: 'Dining Out', exact: true }).click();
					const link = page
						.getByRole('complementary', { name: 'Dining Out', exact: true })
						.getByRole('link', { name: /^Activity for Dining Out/ });
					await expect(link).toHaveAttribute('href', path ?? '');
					await link.click();
					await expect(chosen('Category')).toHaveText('Dining Out');
					const query = new URL(page.url()).searchParams;
					const firstDay = monthOf(-1);
					const lastDay = monthOf(0);
					lastDay.setDate(0);
					expect(query.get('from')).toBe(localIsoDate(firstDay));
					expect(query.get('to')).toBe(localIsoDate(lastDay));
				}
			);

			const first = await step(
				'the overspent item opens the first overspent Category',
				async () => {
					await openBudget(page);
					await toReview.getByRole('button', { name: /^\d+ Categories? overspent$/ }).click();
					const opened = page.locator('[aria-controls="category-inspector"]');
					await expect(opened).toHaveCount(1);
					const name = (await opened.textContent())?.trim() ?? '';
					await expect(page.getByRole('complementary', { name, exact: true })).toContainText(
						'Overspent by'
					);
					return name;
				}
			);

			await step('clicking it again steps to the next overspent Category', async () => {
				await toReview.getByRole('button', { name: /^\d+ Categories overspent$/ }).click();
				const opened = page.locator('[aria-controls="category-inspector"]');
				await expect(opened).not.toHaveText(first);
				const name = (await opened.textContent())?.trim() ?? '';
				await expect(page.getByRole('complementary', { name, exact: true })).toContainText(
					'Overspent by'
				);
			});

			await step('hidden deficits remain actionable without showing the Categories', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await openBudget(page);
				for (const name of ['Dining Out', 'Coffee']) {
					const category = page.getByRole('button', { name, exact: true });
					await category.click({ button: 'right' });
					await page.getByRole('menuitem', { name: 'Hide', exact: true }).click();
					await expect(category).toHaveCount(0);
				}
				const hidden = page.getByRole('region', { name: 'Hidden', exact: true });
				await expect(hidden.getByRole('button', { name: 'Show Dining Out' })).toBeVisible();
				await expect(hidden.getByRole('button', { name: 'Show Coffee' })).toBeVisible();
				const overspentButton = toReview.getByRole('button', {
					name: /^\d+ Categories overspent$/
				});
				const overspentCount = Number.parseInt((await overspentButton.textContent()) ?? '', 10);
				expect(overspentCount).toBeGreaterThanOrEqual(2);
				const visited = new Set<string>();
				let previous = '';
				for (let index = 0; index < overspentCount; index += 1) {
					await overspentButton.click();
					const inspector = page.locator('#category-inspector');
					await expect(inspector).toContainText('Overspent by');
					await expect
						.poll(async () => (await inspector.getAttribute('aria-label')) ?? '')
						.not.toBe(previous);
					previous = (await inspector.getAttribute('aria-label')) ?? '';
					visited.add(previous);
				}
				expect(visited.size).toBe(overspentCount);
				expect(visited.has('Dining Out')).toBe(true);
				expect(visited.has('Coffee')).toBe(true);
				await expect(hidden.getByRole('button', { name: 'Show Dining Out' })).toBeVisible();
				await expect(hidden.getByRole('button', { name: 'Show Coffee' })).toBeVisible();
				await reloadOnceSaved(page);
				await expect(hidden.getByRole('button', { name: 'Show Coffee' })).toBeVisible();
			});

			await page.goto('about:blank');
			await page.setViewportSize({ width: 320, height: 640 });
			const stopTouching = await useATouchScreen(page);
			await withCleanup(
				async () => {
					await step(
						'at 320 px the bank alerts leave four Categories above the tabs, and a touch opens a hidden deficit',
						async () => {
							await openBudget(page);
							const phoneOverspent = toReview.getByRole('button', { name: /^\d+ overspent$/ });
							await expect(phoneOverspent).toBeVisible();
							await expect(
								toReview.getByRole('link', { name: /^\d+ Uncategorized$/ })
							).toBeVisible();
							await expect(toReview.getByRole('link', { name: /^\d+ Unapproved$/ })).toBeVisible();
							await expect(toReview.getByRole('link', { name: /^Bank:/ })).toBeVisible();
							await expect(
								toReview.getByRole('link', { name: /^\d+ bank changes$/ })
							).toBeVisible();
							await expectFourCategoriesAboveTabs(page);
							expect(
								Number.parseInt((await phoneOverspent.textContent()) ?? '', 10)
							).toBeGreaterThanOrEqual(2);
							for (const action of await toReview
								.getByRole('link')
								.or(toReview.getByRole('button'))
								.all()) {
								await expect(action).toBeInViewport({ ratio: 1 });
								expect((await action.boundingBox())?.height).toBeGreaterThanOrEqual(44);
								if (await action.evaluate((node) => node.tagName === 'BUTTON'))
									await expectTapTargetHeight(action, 44);
							}
							await expectNothingPastTheRightEdge(page);
							await tap(page, phoneOverspent);
							await expect(page.getByRole('dialog', { name: 'Dining Out' })).toContainText(
								'Overspent by'
							);
							await tap(page, page.getByRole('button', { name: 'Close Dining Out' }));
							await expect(phoneOverspent).toBeFocused();
						}
					);
				},
				async () => {
					await page.goto('about:blank');
					await stopTouching();
				}
			);
		}
	},
	'month-jump': {
		title:
			'the month heading jumps to any month and year, keeps the arrows, and cannot reach before the first budget month',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const picker = page.getByRole('button', { name: /, choose a month$/ });
			const months = page.getByRole('dialog').or(page.locator('[data-slot="popover-content"]'));
			const showYear = async (year: number) => {
				const grid = months.getByRole('group');
				let shown = Number(await grid.getAttribute('aria-label'));
				while (shown !== year) {
					const later = shown < year;
					await months.getByRole('button', { name: later ? 'Next year' : 'Previous year' }).click();
					shown += later ? 1 : -1;
					await expect(grid).toHaveAttribute('aria-label', String(shown));
				}
			};

			await step('open the month picker from the heading', async () => {
				await page.setViewportSize({ width: 320, height: 640 });
				await openBudget(page);
				await expect(picker).toHaveAccessibleName(`${monthName(0)}, choose a month`);
				await picker.click();
				await expect(months.getByRole('button', { name: monthName(0), exact: true })).toBeFocused();
			});

			await step(
				'months before the first budget month cannot be picked, nor any earlier year',
				async () => {
					const firstMonth = monthOf(-2);
					await showYear(firstMonth.getFullYear());
					await expect(months.getByRole('button', { name: 'Previous year' })).toBeDisabled();
					await expect(
						months.getByRole('button', { name: monthName(-2), exact: true })
					).toBeEnabled();
					const monthBefore = monthOf(-3);
					if (monthBefore.getFullYear() === firstMonth.getFullYear()) {
						await expect(
							months.getByRole('button', { name: monthName(-3), exact: true })
						).toBeDisabled();
					}
				}
			);

			await step('Next year, then a month, jumps there and the URL keeps it', async () => {
				await showYear(monthOf(12).getFullYear());
				await months.getByRole('button', { name: monthName(12), exact: true }).click();
				await expect(page.getByText(monthName(12), { exact: true })).toBeVisible();
				await expect(picker).toBeFocused();
				await reloadOnceSaved(page);
				await expect(page.getByText(monthName(12), { exact: true })).toBeVisible();
			});

			await step('This month is one action within the narrow month picker', async () => {
				await picker.click();
				await months.getByRole('button', { name: 'This month', exact: true }).click();
				await expect(picker).toHaveAccessibleName(`${monthName(0)}, choose a month`);
				await expect(picker).toBeFocused();
				await picker.click();
				await showYear(monthOf(12).getFullYear());
				await months.getByRole('button', { name: monthName(12), exact: true }).click();
			});

			await step('the arrows still step one month', async () => {
				await page.getByRole('button', { name: 'Previous month', exact: true }).click();
				await expect(page.getByText(monthName(11), { exact: true })).toBeVisible();
				await expectNothingPastTheRightEdge(page);
			});

			await step('arrow keys move across and down the grid, and Enter picks one', async () => {
				const nextYear = String(new Date().getFullYear() + 1);
				await picker.click();
				await showYear(Number(nextYear));
				await months.getByRole('button', { name: `June ${nextYear}`, exact: true }).click();
				await expect(page.getByText(`June ${nextYear}`, { exact: true })).toBeVisible();
				await expect(months).toHaveCount(0);
				await expect(picker).toBeFocused();
				await picker.click();
				await expect(
					months.getByRole('button', { name: `June ${nextYear}`, exact: true })
				).toBeFocused();
				await page.keyboard.press('ArrowLeft');
				await expect(
					months.getByRole('button', { name: `May ${nextYear}`, exact: true })
				).toBeFocused();
				await page.keyboard.press('ArrowDown');
				await expect(
					months.getByRole('button', { name: `August ${nextYear}`, exact: true })
				).toBeFocused();
				await page.keyboard.press('Enter');
				await expect(page.getByText(`August ${nextYear}`, { exact: true })).toBeVisible();
			});

			await step(
				"a reload on the linked month shows that month's own Assigned, never another month's dimmed",
				async () => {
					const nextYear = String(new Date().getFullYear() + 1);
					await page.addInitScript(watchForAStaleMonth);
					await reloadOnceSaved(page);
					await expect(page.getByText(`August ${nextYear}`, { exact: true })).toBeVisible();
					await expect(
						page.getByRole('textbox', { name: 'Assigned for Groceries', exact: true })
					).toHaveValue(typed(0));
					expect(await page.evaluate(sawAStaleMonth)).toBe(false);
				}
			);

			await step(
				'after a reload, the month chosen last is the one Back returns to from another Section, with its own Assigned, typed once that month has loaded',
				async () => {
					const nextYear = new Date().getFullYear() + 1;
					const groceries = page.getByRole('textbox', {
						name: 'Assigned for Groceries',
						exact: true
					});
					const shownMonth = (month: string) =>
						page.getByText(`${month} ${String(nextYear)}`, {
							exact: true
						});
					const sync = await pausableSync(page);
					await reloadOnceSaved(page);
					await expect(shownMonth('August')).toBeVisible();
					const august = cents(await groceries.inputValue());
					await picker.click();
					await expect(
						months.getByRole('button', { name: `August ${String(nextYear)}`, exact: true })
					).toBeFocused();
					sync.pause();
					await page.keyboard.press('ArrowRight');
					await page.keyboard.press('Enter');
					await expect(shownMonth('September')).toBeVisible();
					await groceries.focus();
					await expect(groceries).not.toBeFocused();
					const clicked = groceries.click();
					sync.resume();
					await clicked;
					const september = august + 12_345;
					await groceries.fill(typed(september));
					await expect(groceries).toHaveValue(typed(september));
					await groceries.press('Enter');
					await expect(page).toHaveURL(new RegExp(`[?&]month=${String(nextYear)}-09(&|$)`));

					const sections = page.getByRole('navigation', { name: 'Sections', exact: true });
					await sections.getByRole('link', { name: /^Transactions/ }).click();
					await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible();
					await page.goBack();
					await expect(shownMonth('September')).toBeVisible();
					await expect(groceries).toHaveValue(typed(september));

					await page.goForward();
					await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible();
					await page.goBack();
					await expect(shownMonth('September')).toBeVisible();
					await page.getByRole('button', { name: 'Previous month', exact: true }).click();
					await expect(shownMonth('August')).toBeVisible();
					await expect(groceries).toHaveValue(typed(august));
				}
			);

			await step(
				'a Budget entry without a month stays the current month after the next one is viewed from a later entry',
				async () => {
					const groceries = page.getByRole('textbox', {
						name: 'Assigned for Groceries',
						exact: true
					});
					const sections = page.getByRole('navigation', { name: 'Sections', exact: true });
					const showing = async (monthsFromNow: number, amount: number) => {
						await expect(picker).toHaveAccessibleName(
							`${monthName(monthsFromNow)}, choose a month`
						);
						await expect(groceries).toHaveValue(typed(amount));
					};
					await openBudget(page);
					const current = cents(await groceries.inputValue());
					await sections.getByRole('link', { name: /^Transactions/ }).click();
					await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible();
					await sections.getByRole('link', { name: /^Budget/ }).click();
					await showing(0, current);
					await page.getByRole('button', { name: 'Next month', exact: true }).click();
					await groceries.click();
					const next = current + 12_345;
					await groceries.fill(typed(next));
					await groceries.press('Enter');
					await expect(page).toHaveURL(/[?&]month=/);

					await page.goBack();
					await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible();
					await page.goBack();
					await showing(0, current);
					await expect(page).not.toHaveURL(/[?&]month=/);
					await reloadOnceSaved(page);
					await showing(0, current);
					await page.goForward();
					await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible();
					await page.goForward();
					await showing(1, next);
				}
			);

			let stopTouching: (() => Promise<void>) | undefined;
			const checkMonthHistory = async () => {
				await step(
					'after Skip to content, Back from the next month returns to the current month with its own Assigned, on a desktop keyboard and a 320 px touch screen',
					async () => {
						const groceries = page.getByRole('textbox', {
							name: 'Assigned for Groceries',
							exact: true
						});
						const byKeyboard = {
							shows: (amount: number) => expect(groceries).toHaveValue(typed(amount)),
							amount: async () => cents(await groceries.inputValue()),
							async pressNext(next: Locator) {
								await next.focus();
								await page.keyboard.press('Enter');
							},
							async add2468() {
								await groceries.click();
								const next = cents(await groceries.inputValue()) + 2_468;
								await groceries.fill(typed(next));
								await groceries.press('Enter');
								return next;
							}
						};
						const cell = assignedCell(page, 'Groceries');
						const byTouch: typeof byKeyboard = {
							shows: (amount) => expect(cell).toHaveText(typed(amount)),
							amount: async () => cents(await cell.textContent()),
							pressNext: (next) => tap(page, next),
							async add2468() {
								await expect(cell).toBeVisible();
								const next = cents(await cell.textContent()) + 2_468;
								await keypadOn(page).assign(cell, '+24.68');
								return next;
							}
						};
						const skipThenNextThenBack = async (hand: typeof byKeyboard) => {
							const showing = async (monthsFromNow: number, amount: number) => {
								await expect(picker).toHaveAccessibleName(
									`${monthName(monthsFromNow)}, choose a month`
								);
								await hand.shows(amount);
							};
							await openBudget(page);
							const current = await hand.amount();
							await page.keyboard.press('Tab');
							const skip = page.getByRole('link', { name: 'Skip to content', exact: true });
							await expect(skip).toBeFocused();
							await page.keyboard.press('Enter');
							await expect(page).toHaveURL(/\/#main$/);
							await expect(page.locator('#main')).toBeFocused();

							await hand.pressNext(page.getByRole('button', { name: 'Next month', exact: true }));
							await expect(picker).toHaveAccessibleName(`${monthName(1)}, choose a month`);
							const next = await hand.add2468();
							expect(next).not.toBe(current);
							await expect(page).toHaveURL(/[?&]month=.*#main$/);

							await page.goBack();
							await expect(page).toHaveURL(/\/$/);
							await showing(0, current);
							await page.goForward();
							await expect(page).toHaveURL(/[?&]month=.*#main$/);
							await showing(1, next);
							await page.goBack();
							await showing(0, current);
							await reloadOnceSaved(page);
							await showing(0, current);
						};

						await page.goto('about:blank');
						await page.setViewportSize({ width: 1280, height: 800 });
						await skipThenNextThenBack(byKeyboard);

						await page.goto('about:blank');
						await page.setViewportSize({ width: 320, height: 640 });
						stopTouching = await useATouchScreen(page);
						await skipThenNextThenBack(byTouch);
					}
				);
				await step(
					'the month controls and Add menu each have 44 px of clear space for taps',
					async () => {
						await tap(page, picker);
						await tap(page, page.getByRole('button', { name: 'Next year' }));
						const september = `September ${String(monthOf(12).getFullYear())}`;
						await tap(page, page.getByRole('button', { name: september, exact: true }));
						await expect(picker).toHaveAccessibleName(`${september}, choose a month`);
						await expect(picker).toBeFocused();

						for (const control of [
							page.getByRole('button', { name: 'Previous month', exact: true }),
							picker,
							page.getByRole('button', { name: 'Next month', exact: true }),
							page.getByRole('button', { name: 'Add Category or Group', exact: true })
						]) {
							const misses = await control.evaluate((button) => {
								const { x, y, width, height } = button.getBoundingClientRect();
								const cx = x + width / 2;
								const cy = y + height / 2;
								const pixels = Array.from({ length: 44 }, (_, i) => i - 21.5);
								return pixels.filter(
									(offset) =>
										!button.contains(document.elementFromPoint(cx + offset, cy)) ||
										!button.contains(document.elementFromPoint(cx, cy + offset))
								);
							});
							expect(misses, String(control)).toEqual([]);
						}
					}
				);
			};
			await withCleanup(checkMonthHistory, async () => {
				if (stopTouching) {
					await page.goto('about:blank');
					await stopTouching();
				}
			});
		}
	},
	'large-amounts': {
		title:
			'a six-figure Assigned, its Available and its seven-figure Group totals read in full on 320 and 390 px phones, and beside the side panel at 1024 and 1280 px',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const groceries = page.getByRole('textbox', { name: 'Assigned for Groceries', exact: true });
			const groceriesRow = page.getByRole('row').filter({ has: groceries });
			const everyday = page
				.getByRole('rowgroup')
				.filter({ has: page.getByRole('rowheader', { name: /^Everyday/ }) })
				.getByRole('row')
				.first();
			const amountsIn = async (row: Locator) =>
				(
					await row
						.getByRole('cell')
						.evaluateAll((cells) => cells.map((cell) => (cell as HTMLElement).innerText))
				).map((text) => cents(text));
			const sixFigures = 99_999_999;
			const shows = (row: Locator, amount: number) =>
				expect(row.getByText(formatCents(amount)).filter({ visible: true })).toHaveCount(1);

			const before = await step('read the desktop Budget columns', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await openBudget(page);
				const [groupAssigned = 0, , groupAvailable = 0] = await amountsIn(everyday);
				const available = await centsIn(groceriesRow.getByRole('cell').last());
				return {
					assigned: cents(await groceries.inputValue()),
					available,
					groupAssigned,
					groupAvailable
				};
			});
			const raise = sixFigures - before.assigned;

			await step('on a 390 px phone, a six-figure Assigned saves from the table', async () => {
				await page.setViewportSize({ width: 390, height: 640 });
				await groceries.fill(typed(sixFigures));
				await groceries.press('Enter');
				await shows(groceriesRow, before.available + raise);
				await reloadOnceSaved(page);
				await expect(groceries).toHaveValue(typed(sixFigures));
			});

			for (const width of [390, 320, 1024, 1280]) {
				await step(`at ${String(width)} px every amount reads in full`, async () => {
					await page.setViewportSize({ width, height: width < 640 ? 640 : 800 });
					await groceries.scrollIntoViewIfNeeded();
					await expect(groceries).toHaveValue(typed(sixFigures));
					await shows(groceriesRow, before.available + raise);
					await shows(everyday, before.groupAssigned + raise);
					await shows(everyday, before.groupAvailable + raise);
					await expectEveryAmountShownInFull(page.getByRole('table'));
					await expectNothingPastTheRightEdge(page);
				});
			}
		}
	},
	'phone-groups': {
		title:
			'on a 320 px phone Assigned is edited in the table, and a collapsed group keeps its totals and overspending',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const assigned = page.getByRole('textbox', { name: 'Assigned for Groceries', exact: true });
			const readyToAssign = () => centsIn(page.getByTestId('ready-to-assign'));
			const header = (group: string) =>
				page.getByRole('rowheader', { name: new RegExp(`^${group}`) });
			const toggle = (group: string) =>
				header(group).getByRole('button', { name: new RegExp(`^${group}( \\d+ overspent)?$`) });

			await page.goto('about:blank');
			await page.setViewportSize({ width: 320, height: 640 });
			const stopTouching = await useATouchScreen(page);
			await withCleanup(
				async () => {
					await step(
						"on a 320 px touch screen Group and Category actions take taps across 44 px, and a Category's are in its inspector",
						async () => {
							await openBudget(page);
							await expectFourCategoriesAboveTabs(page);
							const rent = page.getByRole('button', { name: 'Rent', exact: true });
							await expectTapTargetHeight(rent, 44);
							await expectTapTargetHeight(
								page.getByRole('button', { name: 'Everyday actions', exact: true }),
								44
							);
							await expectNothingPastTheRightEdge(page);
							await expect(page.getByRole('button', { name: /^Row actions for / })).toHaveCount(0);
							await expect(page.locator('[data-available-action]')).toHaveCount(0);
							await tap(page, rent);
							const inspector = page.getByRole('dialog', { name: 'Rent', exact: true });
							const actions = inspector.getByRole('button', { name: 'Rent actions', exact: true });
							await expectTapTargetHeight(actions, 44);
							await tap(page, actions);
							for (const name of ['Rename', 'Move to group', 'Hide', 'Merge into…'])
								await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
							await page.keyboard.press('Escape');
							await tap(page, inspector.getByRole('button', { name: 'Close Rent', exact: true }));
							await expect(inspector).toBeHidden();
							await expect(rent).toBeFocused();
						}
					);
					await step(
						'on a touch screen Assigned saves from the calculator without opening the inspector',
						async () => {
							const keypad = keypadOn(page);
							const cell = assignedCell(page, 'Groceries');
							const saved = cents(await cell.textContent());
							const ready = await readyToAssign();
							await keypad.open(cell);
							await expect(page.getByRole('dialog')).toHaveCount(1);
							await keypad.spell('+5');
							await tap(page, keypad.key('Done'));
							await expect(page.getByRole('dialog')).toHaveCount(0);
							await expect.poll(readyToAssign).toBe(ready - 500);
							await reloadOnceSaved(page);
							await expect(cell).toHaveText(typed(saved + 500));
							await expect(page.getByRole('dialog')).toHaveCount(0);
						}
					);
					await step(
						'tapping Next month saves the draft for the month it was typed in, and coming back does not reopen the calculator',
						async () => {
							const keypad = keypadOn(page);
							const cell = assignedCell(page, 'Groceries');
							const saved = cents(await cell.textContent());
							await keypad.open(cell);
							await keypad.spell('+5');
							await tap(page, page.getByRole('button', { name: 'Next month', exact: true }));
							await expect(keypad.dock).toHaveCount(0);
							await tap(
								page,
								page.getByRole('button', {
									name: 'Previous month',
									exact: true
								})
							);
							await expect(cell).toHaveText(typed(saved + 500));
							await expect(keypad.dock).toHaveCount(0);
							await reloadOnceSaved(page);
							await expect(cell).toHaveText(typed(saved + 500));
						}
					);
				},
				async () => {
					await page.goto('about:blank');
					await stopTouching();
				}
			);

			const before = await step('open the Budget on a 320 px phone', async () => {
				await openBudget(page);
				await expect(assigned).toBeVisible();
				await expectNothingPastTheRightEdge(page);
				return { assigned: cents(await assigned.inputValue()), ready: await readyToAssign() };
			});

			await step('Assigned saves from the table without opening the inspector', async () => {
				await assigned.fill(typed(before.assigned + 500));
				await assigned.press('Enter');
				await expect.poll(readyToAssign).toBe(before.ready - 500);
				await expect(page.getByRole('dialog')).toHaveCount(0);
				await reloadOnceSaved(page);
				await expect(assigned).toHaveValue(typed(before.assigned + 500));
			});

			const overspentGroup = await step('find a group with an overspent Category', async () => {
				const flagged = page
					.getByRole('rowgroup')
					.filter({ has: page.getByText(/^Overspent by/) })
					.first();
				const name =
					(
						await flagged.getByRole('rowheader').getByRole('button').first().textContent()
					)?.trim() ?? '';
				expect(name).not.toBe('');
				return name;
			});

			await step(
				'collapsing it hides its rows but keeps its totals and an overspent count',
				async () => {
					const row = page.getByRole('rowgroup').filter({ has: header(overspentGroup) });
					const totals = row.getByRole('row').first().getByRole('cell');
					await expect(totals).toHaveText([/^−?\$[\d,]+\.\d\d ?Available ?−?\$[\d,]+\.\d\d$/]);
					const shown = await totals.allTextContents();
					const flagged = await row.getByText(/^Overspent by/).count();
					await toggle(overspentGroup).click();
					await expect(toggle(overspentGroup)).toHaveAttribute('aria-expanded', 'false');
					await expect(row.getByRole('row')).toHaveCount(1);
					await expect(totals).toHaveText(shown);
					await expect(header(overspentGroup)).toContainText(`${String(flagged)} overspent`);
				}
			);

			await step('the collapse lasts through a reload', async () => {
				await reloadOnceSaved(page);
				await expect(toggle(overspentGroup)).toHaveAttribute('aria-expanded', 'false');
			});

			await step('the overspent item opens its Category and expands the group', async () => {
				await page
					.getByRole('region', { name: 'To review', exact: true })
					.getByRole('button', { name: /overspent$/ })
					.click();
				const dialog = page.getByRole('dialog');
				await expect(dialog).toContainText('Overspent by');
				await page.keyboard.press('Escape');
				await expect(toggle(overspentGroup)).toHaveAttribute('aria-expanded', 'true');
			});
		}
	},
	'rta-recovery': {
		title:
			'fixing negative Ready to Assign covers the deficit optimistically, and moving Available back to Ready to Assign undoes cleanly across reload',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const plan = await holdResponseTo(page, 'budget/functions:applyPlan');
			const readyToAssign = () => centsIn(page.getByTestId('ready-to-assign'));
			const emergencyFund = page.getByRole('textbox', {
				name: 'Assigned for Emergency Fund',
				exact: true
			});
			const vacation = page.getByRole('textbox', { name: 'Assigned for Vacation', exact: true });
			const vacationRow = page.getByRole('row').filter({ has: vacation });

			await step('overassign Emergency Fund so Ready to Assign goes negative', async () => {
				await openBudget(page);
				const readyBefore = await readyToAssign();
				const efBefore = cents(await emergencyFund.inputValue());
				await emergencyFund.fill(typed(efBefore + readyBefore + 15_000));
				await emergencyFund.press('Enter');
				await expect.poll(readyToAssign).toBe(-15_000);
				await expect(emergencyFund).not.toHaveAttribute('aria-busy', 'true');
				await expect(page.locator('[data-fix-rta-action]')).toBeVisible();
			});

			await step(
				'Fix Ready to Assign covers from funded categories optimistically and persists across reload',
				async () => {
					await page.locator('[data-fix-rta-action]').click();
					await page
						.getByRole('button', { name: 'Cover from funded Categories', exact: true })
						.click();
					await plan.held;
					await expect.poll(readyToAssign).toBe(0);
					await expect
						.poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
						.toBe('main');
					plan.release();
					await reloadOnceSaved(page);
					await expect.poll(readyToAssign).toBe(0);
					await expect(page.locator('[data-fix-rta-action]')).toHaveCount(0);
				}
			);

			await step(
				'moving Vacation Available back to Ready to Assign and clicking Undo restores exact balances across reload',
				async () => {
					const vacAssignedBefore = cents(await vacation.inputValue());
					const vacAvailableBefore = await centsIn(vacationRow.getByRole('cell').last());
					expect(vacAvailableBefore).toBeGreaterThan(0);

					await vacationRow.locator('[data-available-action]').click();
					await page
						.getByRole('button', { name: 'Move all to Ready to Assign', exact: true })
						.click();
					await expect.poll(readyToAssign).toBe(vacAvailableBefore);
					await expect.poll(() => centsIn(vacationRow.getByRole('cell').last())).toBe(0);

					const undo = page.getByRole('status').getByRole('button', { name: 'Undo', exact: true });
					await expect(undo).toBeVisible();
					await undo.click();
					await expect.poll(readyToAssign).toBe(0);
					await expect(vacation).toHaveValue(typed(vacAssignedBefore));

					await reloadOnceSaved(page);
					await expect.poll(readyToAssign).toBe(0);
					await expect(vacation).toHaveValue(typed(vacAssignedBefore));
					await expect
						.poll(() => centsIn(vacationRow.getByRole('cell').last()))
						.toBe(vacAvailableBefore);
				}
			);

			await step(
				'final donor Take with keyboard restores focus to main when optimistic projection is skipped',
				async () => {
					await page.getByRole('button', { name: 'Next month', exact: true }).click();
					await expect(emergencyFund).toHaveValue('0.00');
					await emergencyFund.fill('50.00');
					await emergencyFund.press('Enter');
					await expect.poll(readyToAssign).toBe(-5_000);
					await expect(emergencyFund).not.toHaveAttribute('aria-busy', 'true');

					await page.locator('[data-fix-rta-action]').click();
					const take = page.locator('[data-donor-take]').filter({ hasText: 'Take $50.00' }).first();
					await take.focus();
					await page.keyboard.press('Enter');
					await expect.poll(readyToAssign).toBe(0);
					await expect(page.locator('[data-fix-rta-action]')).toHaveCount(0);
					await expect
						.poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
						.toBe('main');
				}
			);
		}
	},
	'auto-assign-undo': {
		title:
			'progressive selection scopes Auto-Assign, confirms overspending reset in one atomic plan, Ctrl+Z restores every Category and exposes Redo, and Auto-Assign and Select stay reachable on mobile',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const plan = await holdResponseTo(page, 'budget/functions:applyPlan');
			const readyToAssign = () => centsIn(page.getByTestId('ready-to-assign'));
			const rent = page.getByRole('textbox', { name: 'Assigned for Rent', exact: true });
			const groceries = page.getByRole('textbox', { name: 'Assigned for Groceries', exact: true });
			const emergencyFund = page.getByRole('textbox', {
				name: 'Assigned for Emergency Fund',
				exact: true
			});

			const before = await step('open the Budget and record initial assignments', async () => {
				await openBudget(page);
				const rentVal = await rent.inputValue();
				const groceriesVal = await groceries.inputValue();
				const efVal = await emergencyFund.inputValue();
				const selectedAssignedTotal = cents(rentVal) + cents(groceriesVal) + cents(efVal);
				expect(selectedAssignedTotal).toBeGreaterThan(0);
				return {
					ready: await readyToAssign(),
					selectedAssignedTotal,
					rent: rentVal,
					groceries: groceriesVal,
					emergencyFund: efVal
				};
			});

			await step(
				'Select reveals row checkboxes, Auto-Assign confirms overspending reset, and zeroes the 3 Categories in one atomic plan',
				async () => {
					const expectedReadyAfter = before.ready + before.selectedAssignedTotal;
					await expect(
						page.getByRole('checkbox', { name: 'Select Rent', exact: true })
					).toHaveCount(0);
					await page.getByRole('button', { name: 'Select', exact: true }).click();
					await page.getByRole('checkbox', { name: 'Select Rent', exact: true }).click();
					await page.getByRole('checkbox', { name: 'Select Groceries', exact: true }).click();
					await page.getByRole('checkbox', { name: 'Select Emergency Fund', exact: true }).click();

					const trigger = page.locator('[data-auto-assign-trigger]');
					await expect(trigger).toContainText('Auto-Assign (3 selected)');
					await trigger.click();
					const resetItem = page.getByRole('menuitem', { name: /^Reset assigned to \$0\b/ });
					await expect(resetItem).toBeVisible();
					await expect(resetItem).toContainText(`+${formatCents(before.selectedAssignedTotal)}`);
					await resetItem.click();
					const confirmDialog = page.getByRole('dialog', { name: 'Reset assigned to $0' });
					await expect(confirmDialog).toBeVisible();
					await expect(confirmDialog).toContainText(formatCents(expectedReadyAfter));
					await confirmDialog.getByRole('button', { name: 'Apply', exact: true }).click();
					await plan.held;
					await expect(rent).toHaveAttribute('aria-busy', 'true');
					plan.release();
					await expect(rent).toHaveValue('0.00');
					await expect(groceries).toHaveValue('0.00');
					await expect(emergencyFund).toHaveValue('0.00');
					await expect.poll(readyToAssign).toBe(expectedReadyAfter);
					await expect(page.getByRole('status')).toContainText('Reset assigned to $0');
				}
			);

			await step(
				'Ctrl+Z restores all 3 Categories, exposes Redo, persists across reload, and Auto-Assign and Select stay usable on mobile',
				async () => {
					await page.keyboard.press('Control+z');
					await expect(rent).toHaveValue(before.rent);
					await expect(groceries).toHaveValue(before.groceries);
					await expect(emergencyFund).toHaveValue(before.emergencyFund);
					await expect.poll(readyToAssign).toBe(before.ready);
					await expect(page.getByRole('button', { name: /^Redo / })).toBeVisible();

					await reloadOnceSaved(page);
					await expect(rent).toHaveValue(before.rent);
					await expect(groceries).toHaveValue(before.groceries);
					await expect(emergencyFund).toHaveValue(before.emergencyFund);
					await expect.poll(readyToAssign).toBe(before.ready);

					await page.setViewportSize({ width: 390, height: 640 });
					await expect(page.locator('[data-auto-assign-trigger]')).toBeVisible();
					await page.getByRole('button', { name: 'Select', exact: true }).click();
					await page.getByRole('checkbox', { name: 'Select Rent', exact: true }).click();
					await expect(page.locator('[data-auto-assign-trigger]')).toContainText(
						'Auto-Assign (1 selected)'
					);
					await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
					await expect(page.locator('[data-auto-assign-trigger]')).toHaveText('Auto-Assign');
				}
			);
		}
	}
} satisfies Record<string, Journey>;
