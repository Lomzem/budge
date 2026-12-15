import { expect, type Locator } from '@playwright/test';

import { formatCents } from '../../src/lib/domain/money';
import { failFirstCallTo, pausableSync } from '../heldResponse';
import {
	cents,
	centsIn,
	choose,
	expectTapTargetHeight,
	openBudget,
	reloadOnceSaved,
	tap,
	typed,
	useATouchScreen,
	type Journey
} from './journey';

const save = 'budget:setAssigned';
const move = 'budget:moveMoney';

async function assign(field: Locator, text: string) {
	await field.fill(text);
	await field.blur();
	await expect(field).not.toHaveAttribute('aria-busy', 'true');
}

function mobile(viewport: { width: number; height: number }): Journey {
	return {
		title:
			'touch arithmetic keeps focus, updates the Budget before confirmation and persists the result',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize(viewport);
			const stop = await useATouchScreen(page);
			const groceries = page.getByRole('textbox', { name: 'Assigned for Groceries', exact: true });
			const cell = page.getByRole('cell').filter({ has: groceries });
			const ready = page.getByTestId('ready-to-assign');
			const group = page
				.getByRole('row')
				.filter({ has: page.getByRole('rowheader', { name: /^Everyday/ }) })
				.getByRole('cell')
				.first();
			const subtract = page.getByRole('button', { name: 'Subtract', exact: true });
			const add = page.getByRole('button', { name: 'Add', exact: true });
			const selection = (field: Locator) =>
				field.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]);
			try {
				await step(
					'Give Groceries enough carryover to cover all seeded card spending and assign $100 this month',
					async () => {
						await openBudget(page);
						await page.getByRole('button', { name: 'Previous month' }).click();
						await assign(groceries, '2000');
						await expect(groceries).toHaveValue('2,000.00');
						await page.getByRole('button', { name: 'Next month' }).click();
						await expect(groceries).not.toHaveValue('2,000.00');
						await assign(groceries, '100');
					}
				);
				const writes = await failFirstCallTo(page, save);
				await reloadOnceSaved(page);
				await expect(groceries).toHaveValue('100.00');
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
					'Tap Subtract on the full selection, replace the operator twice, then enter 100',
					async () => {
						await tap(page, groceries);
						await expect(groceries).toHaveAttribute('inputmode', 'decimal');
						await expect.poll(() => selection(groceries)).toEqual([0, 6]);
						await expectTapTargetHeight(subtract, 44);
						await expectTapTargetHeight(add, 44);
						for (const key of [subtract, add, subtract]) {
							await tap(page, key);
							await expect(groceries).toBeFocused();
							await expect(groceries).toHaveValue(key === add ? '100.00+' : '100.00−');
							expect(await selection(groceries)).toEqual([7, 7]);
						}
						await page.keyboard.insertText('100');
						await expect(page.getByText('= $0.00', { exact: true })).toBeVisible();
						await totals(0);
						expect(writes.callsTo(save)).toBe(0);
					}
				);
				await step(
					'Before the server sees the write, Available falls by $100 and Ready to Assign rises by $100',
					async () => {
						await page.keyboard.press('Enter');
						await writes.called(save);
						await expect(groceries).toHaveAttribute('aria-busy', 'true');
						await expect(groceries).toHaveValue('0.00');
						await totals(-10000);
						writes.forward(save);
						await reloadOnceSaved(page);
						expect(writes.callsTo(save)).toBe(1);
						await expect(groceries).toHaveValue('0.00');
						await totals(-10000);
					}
				);
				await step(
					'The inspector keeps arrow focus and adds $5 to a saved negative $20',
					async () => {
						await tap(page, page.getByRole('button', { name: 'Groceries', exact: true }));
						const dialog = page.getByRole('dialog', { name: 'Groceries', exact: true });
						const editor = dialog.getByRole('textbox', { name: 'Assigned this month' });
						await tap(page, editor);
						await expect(editor).toBeFocused();
						for (const key of ['ArrowUp', 'ArrowDown']) {
							await page.keyboard.press(key);
							await expect(editor).toBeFocused();
						}
						await tap(page, subtract);
						await expect(editor).toHaveValue('0.00−');
						await page.keyboard.insertText('20');
						await editor.blur();
						await expect(editor).toHaveValue('−20.00');
						await expect(editor).not.toHaveAttribute('aria-busy', 'true');
						await expect(subtract).toBeHidden();
						await tap(page, editor);
						await expect(editor).toBeFocused();
						await tap(page, add);
						await expect(editor).toBeFocused();
						await expect(editor).toHaveValue('−20.00+');
						await page.keyboard.insertText('5');
						await expect(dialog.getByText('= −$15.00', { exact: true })).toBeVisible();
						await page.keyboard.press('Enter');
						await expect(editor).toHaveValue('−15.00');
						await reloadOnceSaved(page);
						await expect(groceries).toHaveValue('−15.00');
						await totals(-11500);
						expect(writes.callsTo(save)).toBe(3);
					}
				);
			} finally {
				await stop();
			}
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
			try {
				await openBudget(page);
				const phone = page.getByRole('textbox', { name: 'Assigned for Phone', exact: true });
				const internet = page.getByRole('textbox', { name: 'Assigned for Internet', exact: true });
				const before = await centsIn(page.getByTestId('ready-to-assign'));
				const dialog = page.getByRole('dialog', { name: 'Phone', exact: true });
				const editor = dialog.getByRole('textbox', { name: 'Assigned this month' });
				await step(
					'Move $10 from Internet and append +7 then −2 to the pending Phone assignment',
					async () => {
						await tap(page, page.getByRole('button', { name: 'Phone', exact: true }));
						await choose(dialog.getByRole('button', { name: 'From', exact: true }), /^Internet \(/);
						await dialog.getByLabel('Amount', { exact: true }).fill('10');
						await dialog.getByLabel('Amount', { exact: true }).press('Enter');
						await writes.called(move);
						await expect(editor).toHaveValue('55.00');
						await expect(editor).toHaveAttribute('aria-busy', 'true');
						for (const [op, value, queued] of [
							['Add', '7', '+7.00'],
							['Subtract', '2', '+5.00']
						] as const) {
							await editor.evaluate((input: HTMLInputElement) => {
								input.scrollIntoView({ block: 'center' });
							});
							await tap(page, editor);
							await expect(editor).toBeFocused();
							await tap(page, dialog.getByRole('button', { name: op, exact: true }));
							await expect(editor).toBeFocused();
							await page.keyboard.insertText(value);
							await editor.blur();
							await expect(editor).toHaveValue(queued);
						}
						expect(writes.callsTo(save)).toBe(0);
						await tap(page, dialog.getByRole('button', { name: 'Close Phone' }));
						await expect(internet).toHaveValue('50.00');
						await expect.poll(() => centsIn(page.getByTestId('ready-to-assign'))).toBe(before);
					}
				);
				await step(
					'Refuse the move and queued assignment, then retry only the $5 edit',
					async () => {
						writes.failWithServerError(move);
						await writes.called(save);
						await expect(internet).toHaveValue('60.00');
						await expect(phone).toHaveValue('50.00');
						const ready = page.getByTestId('ready-to-assign');
						await expect(ready).toHaveText(formatCents(before - 500));
						writes.failWithServerError(save);
						await expect(phone).toHaveAttribute('aria-invalid', 'true');
						await expect(ready).toHaveText(formatCents(before));
						await expect(phone).toHaveValue('50.00');
						await tap(
							page,
							page.getByRole('button', { name: 'Retry Assigned for Phone', exact: true })
						);
						await expect(phone).not.toHaveAttribute('aria-invalid', 'true');
						await reloadOnceSaved(page);
						await expect(internet).toHaveValue('60.00');
						await expect(phone).toHaveValue('50.00');
						expect(await centsIn(page.getByTestId('ready-to-assign'))).toBe(before - 500);
						expect(writes.callsTo(move)).toBe(1);
						expect(writes.callsTo(save)).toBe(2);
					}
				);
			} finally {
				await stop();
			}
		}
	},
	'optimistic-funding': {
		title: 'cash cover and monthly target funding update totals before the server responds',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const sync = await pausableSync(page);
			await page.setViewportSize({ width: 1280, height: 800 });
			await openBudget(page);
			const rent = page.getByRole('textbox', { name: 'Assigned for Rent', exact: true });
			const inspector = page.getByRole('region', { name: 'Rent', exact: true });
			const ready = page.getByTestId('ready-to-assign');
			const available = page.getByRole('row').filter({ has: rent }).getByRole('cell').last();
			const initial = await centsIn(ready);
			const fund = async (button: Locator, amount: number) => {
				sync.pause();
				try {
					await button.click();
					await expect(rent).toHaveAttribute('aria-busy', 'true');
					await expect(rent).toHaveValue(typed(amount));
					await expect(available).toHaveText(formatCents(amount - 145000));
					await expect(ready).toHaveText(formatCents(initial + 145000 - amount));
				} finally {
					sync.resume();
				}
				await expect(rent).not.toHaveAttribute('aria-busy', 'true');
			};
			await step('Cover a $5 cash shortfall in Rent', async () => {
				await assign(rent, '1445');
				await page.getByRole('button', { name: 'Rent', exact: true }).click();
				await fund(
					inspector.getByRole('button', { name: 'Cover $5.00 from Ready to Assign' }),
					145000
				);
			});
			await step('Fund the remaining $25 on a monthly target and reload', async () => {
				await inspector.getByRole('button', { name: 'Add Target' }).click();
				const dialog = page.getByRole('dialog');
				await dialog.getByLabel('Amount', { exact: true }).fill('1475');
				await dialog.getByLabel('Set aside the amount', { exact: true }).check();
				await dialog.getByRole('button', { name: 'Save' }).click();
				await fund(inspector.getByRole('button', { name: 'Assign $25.00', exact: true }), 147500);
				await reloadOnceSaved(page);
				await expect(rent).toHaveValue('1,475.00');
				await expect(available).toHaveText('$25.00');
				await expect(ready).toHaveText(formatCents(initial - 2500));
			});
		}
	}
} satisfies Record<string, Journey>;
