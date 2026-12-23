import { expect, type Locator, type Page } from '@playwright/test';

import { formatCents } from '../../src/lib/shared/domain/money';
import { failFirstCallTo } from '../heldResponse';
import { withCleanup } from '../../scripts/local/cleanup';
import {
	cents,
	centsIn,
	choose,
	expectClearOf,
	expectNothingPastTheRightEdge,
	expectOnTop,
	expectTapTargetHeight,
	openBudget,
	reloadOnceSaved,
	tap,
	typed,
	useATouchScreen,
	waitUntilSaved,
	type Journey
} from './journey';
import { assignedCell, keypadOn } from './keypad';

const save = 'budget/functions:setAssigned';
const move = 'budget/functions:moveMoney';

async function assign(field: Locator, text: string) {
	await field.fill(text);
	await field.blur();
	await expect(field).not.toHaveAttribute('aria-busy', 'true');
}

async function changeMonth(page: Page, direction: 'Previous' | 'Next', field: Locator) {
	const picker = page.getByRole('button', { name: /, choose a month$/ });
	const currentMonth = await picker.getAttribute('aria-label');
	await page.getByRole('button', { name: `${direction} month`, exact: true }).click();
	await expect(picker).not.toHaveAccessibleName(currentMonth ?? '');
	await expect(page.locator('[aria-busy="false"]').filter({ has: field })).toBeVisible();
}

function mobile(viewport: { width: number; height: number }): Journey {
	return {
		title:
			'the touch calculator updates the Budget before confirmation, persists each result, and keeps every overlapping digit',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize(viewport);
			const stop = await useATouchScreen(page);
			const keypad = keypadOn(page);
			const { dock, key, result, expression } = keypad;
			const groceries = assignedCell(page, 'Groceries');
			const diningOut = assignedCell(page, 'Dining Out');
			const cell = page.getByRole('cell').filter({ has: groceries });
			const ready = page.getByTestId('ready-to-assign');
			const group = page
				.getByRole('row')
				.filter({ has: page.getByRole('rowheader', { name: /^Everyday/ }) })
				.getByRole('cell')
				.first();
			await withCleanup(
				async () => {
					await step(
						'Give Groceries enough carryover to cover all seeded card spending and assign $100 this month',
						async () => {
							await openBudget(page);
							await changeMonth(page, 'Previous', groceries);
							await keypad.assign(groceries, '2000');
							await expect(groceries).toHaveText('2,000.00');
							await expect(groceries).not.toHaveAttribute('aria-busy', 'true');
							await changeMonth(page, 'Next', groceries);
							await expect(groceries).toHaveText('380.00');
							await keypad.assign(groceries, '100');
						}
					);
					const writes = await failFirstCallTo(page, save);
					await reloadOnceSaved(page);
					await expect(groceries).toHaveText('100.00');
					const amountIn = async (field: Locator) =>
						cents(/−?\$[\d,]+\.\d{2}/.exec(await field.innerText())?.[0] ?? '');
					const available = await amountIn(cell);
					const assigned = await amountIn(group);
					const before = await centsIn(ready);
					const totals = async (delta: number) => {
						await expect(cell).toContainText(formatCents(available + delta));
						await expect.poll(() => amountIn(group)).toBe(assigned + delta);
						await expect(ready).toHaveText(formatCents(before - delta));
					};
					await step(
						'Tap Subtract on the saved amount, replace the operator twice, then enter 100',
						async () => {
							await keypad.open(groceries);
							await expectOnTop(groceries);
							await expectNothingPastTheRightEdge(page);
							for (const name of ['Subtract', 'Add', '0', 'Next', 'Done'])
								await expectTapTargetHeight(key(name), 48);
							for (const sign of ['−', '+', '−']) {
								await keypad.spell(sign);
								await expect(expression(`100.00 ${sign}`)).toBeVisible();
								await expect(result).toHaveText('= $100.00');
								await expect(dock).toBeFocused();
							}
							await keypad.spell('100');
							await expect(expression('100.00 − 100')).toBeVisible();
							await expect(result).toHaveText('= $0.00');
							await expect(dock).toContainText(`Available ${formatCents(available - 10000)}`);
							await totals(0);
							expect(writes.callsTo(save)).toBe(0);
						}
					);
					await step(
						'Before the server sees the write, Available falls by $100 and Ready to Assign rises by $100',
						async () => {
							await tap(page, key('Done'));
							await writes.called(save);
							await expect(dock).toHaveCount(0);
							await expect(groceries).toBeFocused();
							await expect(groceries).toHaveAttribute('aria-busy', 'true');
							await expect(groceries).toHaveText('0.00');
							await totals(-10000);
							writes.forward(save);
							await reloadOnceSaved(page);
							expect(writes.callsTo(save)).toBe(1);
							await expect(groceries).toHaveText('0.00');
							await totals(-10000);
						}
					);
					await step(
						'The inspector keeps arrow focus and adds to and multiplies a saved negative amount',
						async () => {
							await tap(page, page.getByRole('button', { name: 'Groceries', exact: true }));
							const dialog = page.getByRole('dialog', { name: 'Groceries', exact: true });
							const editor = dialog.getByRole('button', {
								name: 'Assigned this month',
								exact: true
							});
							await keypad.open(editor);
							await expect(key('Next')).toHaveCount(0);
							for (const arrow of ['ArrowUp', 'ArrowDown']) {
								await page.keyboard.press(arrow);
								await expect(dock).toBeFocused();
							}
							await keypad.spell('−');
							await expect(expression('0.00 −')).toBeVisible();
							await keypad.spell('20');
							await tap(page, dialog.getByText('Carried forward', { exact: true }));
							await expect(dock).toHaveCount(0);
							await expect(dialog).toBeVisible();
							await expect(editor).toHaveText('−20.00');
							await expect(editor).not.toHaveAttribute('aria-busy', 'true');
							await keypad.open(editor);
							await keypad.spell('+');
							await expect(expression('−20.00 +')).toBeVisible();
							await keypad.spell('5');
							await expect(result).toHaveText('= −$15.00');
							await page.keyboard.press('Enter');
							await expect(dock).toHaveCount(0);
							await expect(editor).toHaveText('−15.00');
							await expect(editor).toBeFocused();
							await expect(editor).not.toHaveAttribute('aria-busy', 'true');
							await keypad.open(editor);
							await keypad.spell('×2');
							await expect(expression('−15.00 × 2')).toBeVisible();
							await expect(result).toHaveText('= −$30.00');
							await page.keyboard.press('Enter');
							await expect(dock).toHaveCount(0);
							await expect(editor).toHaveText('−30.00');
							await expect(editor).toBeFocused();
							await reloadOnceSaved(page);
							await expect(groceries).toHaveText('−30.00');
							await totals(-13000);
							expect(writes.callsTo(save)).toBe(4);
						}
					);
					await step(
						'Clear, multiply and divide spell $4.50, and Next saves it and moves on',
						async () => {
							await keypad.open(groceries);
							await keypad.spell('7');
							await tap(page, key('Clear'));
							await expect(result).toHaveText('= $0.00');
							await keypad.spell('12×1.5');
							await expect(expression('12 × 1.5')).toBeVisible();
							await expect(result).toHaveText('= $18.00');
							await keypad.spell('÷4');
							await expect(expression('12 × 1.5 ÷ 4')).toBeVisible();
							await expect(result).toHaveText('= $4.50');
							expect(writes.callsTo(save)).toBe(4);
							await tap(page, key('Next'));
							await expect(dock).toHaveAccessibleName('Assigned for Dining Out');
							await expect(groceries).toHaveText('4.50');
							await expectOnTop(diningOut);
							await waitUntilSaved(page);
							expect(writes.callsTo(save)).toBe(5);
						}
					);
					const dining = cents(await diningOut.textContent());
					await step(
						'An amount divided by zero stays open, then a tap on another Assigned saves and moves the same calculator',
						async () => {
							const opened = await dock.elementHandle();
							await keypad.spell('÷0');
							await expect(dock.getByRole('alert')).toHaveText('Invalid amount');
							await groceries.evaluate((field) => {
								field.scrollIntoView({ block: 'nearest' });
							});
							await tap(page, groceries);
							await expect(dock).toHaveAccessibleName('Assigned for Dining Out');
							await expect(expression(`${typed(dining).replace(',', '')} ÷ 0`)).toBeVisible();
							await tap(page, key('Delete'));
							await keypad.spell('+3');
							await expect(result).toHaveText(`= ${formatCents(dining + 300)}`);
							await tap(page, groceries);
							await expect(dock).toHaveAccessibleName('Assigned for Groceries');
							await expect(diningOut).toHaveText(typed(dining + 300));
							expect(await opened.evaluate((element) => element.isConnected)).toBe(true);
							await waitUntilSaved(page);
							expect(writes.callsTo(save)).toBe(6);
						}
					);
					await step('Two thumbs that overlap both land, once each', async () => {
						await keypad.pressTogether('6', '2');
						await expect(expression('62')).toBeVisible();
						await keypad.pressTogether('5', 'Add');
						await expect(expression('625 +')).toBeVisible();
						await keypad.pressTogether('8', '9');
						await expect(expression('625 + 89')).toBeVisible();
						await tap(page, key('Cancel'));
						await expect(dock).toHaveCount(0);
						await expect(groceries).toHaveText('4.50');
						expect(writes.callsTo(save)).toBe(6);
					});
					await step(
						'A hardware keyboard spells an amount, moves between rows, and Escape drops the draft',
						async () => {
							await keypad.open(groceries);
							await page.keyboard.type('12*3/');
							await expect(expression('12 × 3 ÷')).toBeVisible();
							await page.keyboard.press('Escape');
							await expect(dock).toHaveCount(0);
							await expect(groceries).toHaveText('4.50');
							await keypad.open(groceries);
							await page.keyboard.press('ArrowDown');
							await expect(dock).toHaveAccessibleName('Assigned for Dining Out');
							await page.keyboard.press('ArrowUp');
							await expect(dock).toHaveAccessibleName('Assigned for Groceries');
							await page.keyboard.type('10-');
							await page.keyboard.press('Enter');
							await expect(dock).toHaveAccessibleName('Assigned for Dining Out');
							await expect(groceries).toHaveText('10.00');
							await waitUntilSaved(page);
							expect(writes.callsTo(save)).toBe(7);
						}
					);
					await step(
						'The last Category scrolls clear above the calculator, and every save persists',
						async () => {
							const last = page.getByRole('button', { name: /^Assigned for / }).last();
							await last.evaluate((field) => {
								field.scrollIntoView({ block: 'nearest' });
							});
							await expectClearOf(last, dock);
							await tap(page, last);
							await expect(last).toHaveAttribute('aria-expanded', 'true');
							await expect(key('Next')).toHaveAttribute('aria-disabled', 'true');
							await page.keyboard.press('Enter');
							await expect(dock).toHaveCount(0);
							await reloadOnceSaved(page);
							await expect(groceries).toHaveText('10.00');
							await expect(diningOut).toHaveText(typed(dining + 300));
							await expect(ready).toHaveText(formatCents(before + 9000 - 300));
							expect(writes.callsTo(save)).toBe(7);
						}
					);
				},
				async () => {
					await stop();
				}
			);
		}
	};
}

export const optimisticBudget = {
	'arithmetic-320': mobile({ width: 320, height: 640 }),
	'arithmetic-390': mobile({ width: 390, height: 844 }),
	'optimistic-move': {
		title:
			'a refused move rolls back both sides and queued touch arithmetic uses the confirmed base once',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			const stop = await useATouchScreen(page);
			const writes = await failFirstCallTo(page, move, save);
			await withCleanup(
				async () => {
					await openBudget(page);
					const keypad = keypadOn(page);
					const phone = assignedCell(page, 'Phone');
					const internet = assignedCell(page, 'Internet');
					const before = await centsIn(page.getByTestId('ready-to-assign'));
					const dialog = page.getByRole('dialog', { name: 'Phone', exact: true });
					const editor = dialog.getByRole('button', { name: 'Assigned this month', exact: true });
					await step(
						'Move $10 from Internet and append +7 then −2 to the pending Phone assignment',
						async () => {
							await tap(page, page.getByRole('button', { name: 'Phone', exact: true }));
							await tap(page, dialog.getByRole('button', { name: 'Move money', exact: true }));
							await choose(dialog.getByRole('button', { name: 'From', exact: true }), 'Internet');
							await dialog.getByLabel('Amount', { exact: true }).fill('10');
							await dialog.getByLabel('Amount', { exact: true }).press('Enter');
							await writes.called(move);
							await expect(editor).toHaveText('55.00');
							await expect(editor).toHaveAttribute('aria-busy', 'true');
							await editor.evaluate((field) => {
								field.scrollIntoView({ block: 'center' });
							});
							await keypad.open(editor);
							await keypad.spell('+');
							await expect(keypad.expression('55.00 +')).toBeVisible();
							await tap(page, keypad.key('Done'));
							await expect(keypad.dock).toHaveCount(0);
							await expect(editor).toHaveText('55.00');
							for (const [shown, keys, queued] of [
								['55.00 + 7', '+7', '+7.00'],
								['+7.00 − 2', '−2', '+5.00']
							] as const) {
								await keypad.open(editor);
								await keypad.spell(keys);
								await expect(keypad.expression(shown)).toBeVisible();
								await tap(page, keypad.key('Done'));
								await expect(keypad.dock).toHaveCount(0);
								await expect(editor).toBeFocused();
								await expect(editor).toHaveText(queued);
							}
							expect(writes.callsTo(save)).toBe(0);
							await tap(page, dialog.getByRole('button', { name: 'Close Phone' }));
							await expect(internet).toHaveText('50.00');
							await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(before);
						}
					);
					await step(
						'Refuse the move and queued assignment, then retry only the $5 edit',
						async () => {
							writes.failWithServerError(move);
							await writes.called(save);
							await expect(internet).toHaveText('60.00');
							await expect(phone).toHaveText('50.00');
							const ready = page.getByTestId('ready-to-assign');
							await expect(ready).toHaveText(formatCents(before - 500));
							writes.failWithServerError(save);
							await expect(phone).toHaveAccessibleDescription('50.00 Not saved');
							await expect(ready).toHaveText(formatCents(before));
							await expect(phone).toHaveText('50.00');
							await tap(
								page,
								page.getByRole('button', { name: 'Retry Assigned for Phone', exact: true })
							);
							await expect(phone).toHaveAccessibleDescription('50.00');
							await reloadOnceSaved(page);
							await expect(internet).toHaveText('60.00');
							await expect(phone).toHaveText('50.00');
							expect(await centsIn(page.getByTestId('ready-to-assign'))).toBe(before - 500);
							expect(writes.callsTo(move)).toBe(1);
							expect(writes.callsTo(save)).toBe(2);
						}
					);
				},
				async () => {
					await stop();
				}
			);
		}
	},
	'optimistic-funding': {
		title:
			'cash cover and target funding update totals immediately and a keyboard retry funds the target once',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const cover = 'budget/functions:cover';
			const fund = 'budget/functions:assignNeeded';
			const writes = await failFirstCallTo(page, cover, fund);
			await page.setViewportSize({ width: 1280, height: 800 });
			await openBudget(page);
			const rent = page.getByRole('textbox', { name: 'Assigned for Rent', exact: true });
			const inspector = page.getByRole('complementary', { name: 'Rent', exact: true });
			const ready = page.getByTestId('ready-to-assign');
			const row = page.getByRole('row').filter({ has: rent });
			const available = row.getByRole('cell').last();
			const initial = await centsIn(ready);
			const totals = async (amount: number) => {
				await expect(rent).toHaveValue(typed(amount));
				await expect(available).toHaveText(formatCents(amount - 145000));
				await expect(ready).toHaveText(formatCents(initial + 145000 - amount));
			};
			const button = inspector.getByRole('button', { name: 'Assign $25.00', exact: true });
			const error = inspector.getByRole('alert');
			const setTarget = async (action: 'Add Target' | 'Edit Target', amount: string) => {
				await inspector.getByRole('button', { name: action }).click();
				const dialog = page.getByRole('dialog');
				await dialog.getByLabel('Amount', { exact: true }).fill(amount);
				await dialog.getByLabel('Set aside the amount', { exact: true }).check();
				await dialog.getByRole('button', { name: 'Save' }).click();
				await expect(dialog).toBeHidden();
			};
			await step('Cover a $5 cash shortfall in Rent', async () => {
				await assign(rent, '1445');
				await page.getByRole('button', { name: 'Rent', exact: true }).click();
				await inspector.getByRole('button', { name: 'Cover $5.00 from Ready to Assign' }).click();
				await writes.called(cover);
				await expect(rent).toHaveAttribute('aria-busy', 'true');
				await totals(145000);
				writes.forward(cover);
				await expect(rent).not.toHaveAttribute('aria-busy', 'true');
				await totals(145000);
			});
			await step('A table refusal stays with its month and clears on a target edit', async () => {
				await setTarget('Add Target', '1480');
				const fromTable = row.getByRole('button', { name: 'Assign $30.00 to Rent' });
				await fromTable.press('Enter');
				await writes.called(fund);
				await totals(148000);
				writes.failWithServerError(fund);
				await totals(145000);
				await expect(fromTable).toBeFocused();
				await expect(row.getByRole('alert')).toBeVisible();
				await expect(error).toBeHidden();
				await changeMonth(page, 'Previous', rent);
				await expect(fromTable).toBeVisible();
				await expect(row.getByRole('alert')).toBeHidden();
				await changeMonth(page, 'Next', rent);
				await setTarget('Edit Target', '1475');
				await expect(button).toBeVisible();
				await expect(row.getByRole('alert')).toBeHidden();
			});
			await step('Reject the $25 target assignment and roll back all totals', async () => {
				writes.failNext(fund);
				await button.press('Enter');
				await writes.called(fund);
				await expect(rent).toHaveAttribute('aria-busy', 'true');
				await totals(147500);
				await expect(button).toBeHidden();
				writes.failWithServerError(fund);
				await expect(rent).not.toHaveAttribute('aria-busy', 'true');
				await totals(145000);
				await expect(button).toBeVisible();
				await expect(error).toBeVisible();
				await expect(error).toContainText('Assign failed');
				await expect(button).toHaveAccessibleDescription('Assign failed');
				await expect(button).toBeFocused();
			});
			await step('Retry with Enter and reload with exactly $25 more assigned', async () => {
				await page.keyboard.press('Enter');
				await expect(error).toBeHidden();
				await expect(rent).not.toHaveAttribute('aria-busy', 'true');
				await totals(147500);
				await reloadOnceSaved(page);
				expect(writes.callsTo(fund)).toBe(3);
				await expect(rent).toHaveValue('1,475.00');
				await expect(available).toHaveText('$25.00');
				await expect(ready).toHaveText(formatCents(initial - 2500));
			});
		}
	}
} satisfies Record<string, Journey>;
