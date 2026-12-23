import { expect, type Locator } from '@playwright/test';

import { withholdQueryResult } from '../heldResponse';
import { withCleanup } from '../../scripts/local/cleanup';
import {
	centsIn,
	choose,
	expectNothingPastTheRightEdge,
	expectTapTargetHeight,
	openAccount,
	openAddTransaction,
	reloadOnceSaved,
	tap,
	useATouchScreen,
	type Journey
} from './journey';

async function tapToggleTwice(dialog: Locator, line: number, amount: string, negated: string) {
	const field = dialog.getByLabel(`Line ${String(line)} amount`);
	const toggle = dialog.getByRole('button', { name: `Toggle sign for Line ${String(line)}` });
	await expectTapTargetHeight(toggle, 44);
	for (const [value, pressed] of [
		[negated, 'true'],
		[amount, 'false']
	] as const) {
		await tap(dialog.page(), toggle);
		await expect(field).toHaveValue(value);
		await expect(field).toBeFocused();
		await expect(toggle).toHaveAttribute('aria-pressed', pressed);
		await expect
			.poll(() =>
				field.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])
			)
			.toEqual([value.length, value.length]);
	}
}

export const splits = {
	'manual-touch': {
		title: 'Save from the last amount records one split with both manually entered amounts',
		fixture: 'budget-with-accounts',
		run: async (page) => {
			await page.goto('/');
			await openAccount(page, 'Checking');
			await page.setViewportSize({ width: 320, height: 640 });
			const stop = await useATouchScreen(page);
			await withCleanup(
				async () => {
					const balance = page.getByTestId('account-balance');
					const before = await centsIn(balance);
					const dialog = page.getByRole('dialog');
					await openAddTransaction(page);
					await dialog.getByLabel('Payee').fill('Sample Manual Split');
					await dialog.getByLabel('Amount', { exact: true }).fill('10.00');
					await choose(dialog.getByLabel('Category or Transfer'), 'Split across Categories');
					await choose(dialog.getByLabel('Line 1 Category'), 'Groceries');
					await dialog.getByLabel('Line 1 amount').fill('6.00');
					await choose(dialog.getByLabel('Line 2 Category'), 'Gifts');
					await tapToggleTwice(dialog, 1, '6.00', '−6.00');
					const last = dialog.getByLabel('Line 2 amount');
					await last.fill('4');
					await expect(dialog.getByText('Fully split')).toBeVisible();
					await expect(last).toBeFocused();
					await tapToggleTwice(dialog, 2, '4', '−4');
					await expectNothingPastTheRightEdge(page);
					await expect(dialog.getByText('Fully split')).toBeVisible();
					const save = dialog.getByRole('button', { name: 'Save', exact: true });
					await tap(page, save);
					await expect(dialog).toBeHidden();
					await reloadOnceSaved(page);
					await expect.poll(() => centsIn(balance)).toBe(before - 1000);
					const edit = page.getByRole('button', { name: /^Sample Manual Split,/ });
					await expect(edit).toHaveCount(1);
					await edit.click();
					await expect(dialog.getByLabel('Line 1 amount')).toHaveValue('6.00');
					await expect(dialog.getByLabel('Line 2 amount')).toHaveValue('4.00');
					await expect(dialog.getByLabel('Line 3 amount')).toHaveCount(0);
				},
				async () => {
					await stop();
				}
			);
		}
	},
	lines: {
		title: 'a split shows "Split" in the list, and its lines can be added, edited, and removed',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const memo = 'Smoke test split';
			const row = page.getByRole('row').filter({ hasText: memo });
			const dialog = page.getByRole('dialog');
			const remainder = dialog.getByText(/(left to split|over the amount|Fully split)$/);

			await step(
				'start a $50.00 Transaction on Card and point at Split while the Payee’s remembered Category is still being looked up; the list holds still when the answer comes, so the click picks Split',
				async () => {
					const lookup = await withholdQueryResult(page, 'payees/functions:lastCategory');
					await page.goto('/');
					await openAccount(page, 'Card');
					await openAddTransaction(page);
					await dialog.getByLabel('Payee').fill('Smoke Test Warehouse');
					const minusSignTheDirectionOverridesInTheLines = '-50.00';
					await dialog.getByLabel('Amount').fill(minusSignTheDirectionOverridesInTheLines);
					await dialog.getByRole('button', { name: 'Add memo', exact: true }).click();
					await expect(dialog.getByLabel('Memo', { exact: true })).toBeFocused();
					await dialog.getByLabel('Memo', { exact: true }).fill(memo);
					const category = dialog.getByLabel('Category or Transfer');
					await expect(category).toHaveText('Loading…');
					await category.click();
					const split = page.getByRole('option', { name: 'Split across Categories', exact: true });
					const box = await split.boundingBox();
					if (box === null) throw new Error('Split across Categories is not on screen');
					const pointer = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
					await page.mouse.move(pointer.x, pointer.y);
					lookup.release();
					await expect(category).toHaveText('Uncategorized');
					await page.mouse.click(pointer.x, pointer.y);
					await expect(category).toHaveText('Split across Categories');
				}
			);

			await step(
				'the lines start empty with the whole amount left, Save points at the first unfinished line, and each fix moves the alert on',
				async () => {
					await expect(dialog.getByLabel('Line 1 amount')).toHaveValue('');
					await expect(remainder).toHaveText('$50.00 left to split');
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(dialog.getByRole('alert')).toHaveText('Line 1: Empty');
					const lineOneCategory = dialog.getByLabel('Line 1 Category');
					await expect(lineOneCategory).toBeFocused();
					await expect(lineOneCategory).toHaveAttribute('aria-invalid', 'true');
					await expect(lineOneCategory).toHaveAccessibleDescription('Line 1: Empty');
					await choose(lineOneCategory, 'Groceries');
					await expect(dialog.getByRole('alert')).toHaveText('Line 1 amount: Required');
					await expect(lineOneCategory).not.toHaveAttribute('aria-invalid');
					await dialog.getByLabel('Line 1 amount').fill('30.00');
					await expect(dialog.getByRole('alert')).toHaveText('Line 2: Empty');
					await expect(remainder).toHaveText('$20.00 left to split');
				}
			);

			await step(
				'Add line focuses the new line without blaming it yet; lines over the amount refuse to save; once they add up, the row reads Split',
				async () => {
					await choose(dialog.getByLabel('Line 2 Category'), 'Gifts');
					await dialog.getByLabel('Line 2 amount').fill('12.00');
					await dialog.getByLabel('Line 2 amount').press('Enter');
					const lineThreeCategory = dialog.getByLabel('Line 3 Category');
					await expect(lineThreeCategory).toBeFocused();
					await expect(lineThreeCategory).not.toHaveAttribute('aria-invalid');
					await expect(dialog.getByRole('alert')).toHaveText('');
					await choose(lineThreeCategory, 'Coffee');
					await dialog.getByLabel('Line 3 amount').fill('9.00');
					await expect(remainder).toHaveText('$1.00 over the amount');
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(dialog.getByRole('alert')).toHaveText('$1.00 over the amount');
					await expect(dialog.getByLabel('Line 3 amount')).toBeFocused();
					await dialog.getByLabel('Line 3 amount').fill('8.00');
					await expect(remainder).toHaveText('Fully split');
					await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toHaveAttribute(
						'aria-keyshortcuts',
						'Control+Enter Meta+Enter'
					);
					await dialog.getByLabel('Line 3 amount').press('Control+Enter');
					await expect(dialog).toBeHidden();
					await expect(
						row.getByText('Split', { exact: true }).filter({ visible: true })
					).toBeVisible();
				}
			);

			await step(
				'editing shows the saved lines; removing one and giving its amount to another saves',
				async () => {
					await row.getByRole('button', { name: /^Smoke Test Warehouse/ }).click();
					await expect(dialog.getByLabel('Line 3 amount')).toHaveValue('8.00');
					await choose(dialog.getByLabel('Category or Transfer'), 'Split across Categories');
					await expect(dialog.getByLabel('Line 3 amount')).toHaveValue('8.00');
					await dialog.getByRole('button', { name: 'Remove line 3' }).click();
					await expect(dialog.getByLabel('Line 2 Category')).toBeFocused();
					await expect(remainder).toHaveText('$8.00 left to split');
					await dialog.getByLabel('Line 2 amount').fill('20.00');
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(dialog).toBeHidden();
					await row.getByRole('button', { name: /^Smoke Test Warehouse/ }).click();
					await expect(dialog.getByLabel('Line 2 amount')).toHaveValue('20.00');
					await expect(dialog.getByLabel('Line 3 amount')).toHaveCount(0);
					await dialog.getByLabel('Line 1 amount').fill('31.00');
					await dialog.getByLabel('Line 2 amount').fill('19.00');
					await expect(remainder).toHaveText('Fully split');
					await dialog.getByLabel('Line 2 amount').press('Enter');
					await expect(dialog).toBeHidden();
					await row.getByRole('button', { name: /^Smoke Test Warehouse/ }).click();
					await expect(dialog.getByLabel('Line 1 amount')).toHaveValue('31.00');
					await expect(dialog.getByLabel('Line 2 amount')).toHaveValue('19.00');
				}
			);

			await step(
				'the direct Split path saves a $6 and $4 split in nine clicks including the menu and Add',
				async () => {
					await page.keyboard.press('Escape');
					await expect(dialog).toBeHidden();
					const balance = page.getByTestId('account-balance');
					const before = await centsIn(balance);
					await openAddTransaction(page);
					await expect(dialog.getByLabel('Amount', { exact: true })).toBeFocused();
					await page.keyboard.type('10');
					await dialog.getByLabel('Payee').click();
					await page.keyboard.type('Sample Quick Split');
					await dialog.getByRole('button', { name: 'Split', exact: true }).click();
					await page.getByRole('option', { name: 'Coffee', exact: true }).click();
					await dialog.getByLabel('Line 1 amount').click();
					await page.keyboard.type('6');
					await choose(dialog.getByLabel('Line 2 Category'), 'Gifts');
					await expect(remainder).toHaveText('$4.00 left to split');
					await dialog.getByRole('button', { name: 'Save', exact: true }).click();
					await expect(dialog).toBeHidden();
					await expect.poll(() => centsIn(balance)).toBe(before - 1000);
					await page.getByRole('button', { name: /^Sample Quick Split,/ }).click();
					await expect(dialog.getByLabel('Line 1 amount')).toHaveValue('6.00');
					await expect(dialog.getByLabel('Line 2 amount')).toHaveValue('4.00');
				}
			);
		}
	},
	restart: {
		title:
			'returning to Split keeps the draft, and line memos show only when they have text or are asked for',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const dialog = page.getByRole('dialog', { name: 'Add Transaction' });
			const category = dialog.getByLabel('Category or Transfer');

			await step('split $50.00 into a noted Gifts line and a second line', async () => {
				await page.goto('/');
				await openAccount(page, 'Card');
				await openAddTransaction(page);
				await dialog.getByLabel('Amount').fill('50.00');
				await dialog.getByRole('button', { name: 'Split', exact: true }).click();
				await page.getByRole('option', { name: 'Gifts', exact: true }).click();
				await expect(dialog.getByLabel('Line 1 Category')).toHaveText('Gifts');
				await dialog.getByLabel('Line 1 amount').fill('30.00');
				await expect(dialog.getByLabel('Line 1 memo')).toHaveCount(0);
				await dialog.getByRole('button', { name: 'Add memo to line 1' }).click();
				await expect(dialog.getByLabel('Line 1 memo')).toBeFocused();
				await dialog.getByLabel('Line 1 memo').fill('Sample line note');
				await dialog.getByLabel('Line 2 amount').fill('20.00');
				await dialog.getByRole('button', { name: 'Add line' }).click();
			});

			await step('leave for Groceries, change the amount to $80.00, and split again', async () => {
				await choose(category, 'Groceries');
				await dialog.getByLabel('Amount').fill('80.00');
				await choose(category, 'Split across Categories');
			});

			await step(
				'the new total leaves $30.00 after the original lines, including their memo',
				async () => {
					await expect(dialog.getByLabel('Line 1 amount')).toHaveValue('30.00');
					await expect(dialog.getByText('$30.00 left to split')).toBeVisible();
					await expect(dialog.getByLabel('Line 1 memo')).toHaveValue('Sample line note');
					await expect(dialog.getByRole('button', { name: 'Add memo to line 1' })).toHaveCount(0);
					await expect(dialog.getByLabel('Line 1 Category')).toHaveText('Gifts');
					await expect(dialog.getByLabel('Line 2 amount')).toHaveValue('20.00');
					await expect(dialog.getByLabel('Line 3 amount')).toHaveValue('');
					await dialog.getByLabel('Amount', { exact: true }).fill('45.00');
					await choose(dialog.getByLabel('Line 3 Category'), 'Coffee');
					await dialog.getByRole('button', { name: 'Fill remainder −$5.00' }).click();
					await expect(dialog.getByLabel('Line 3 amount')).toHaveValue('−5.00');
					await expect(dialog.getByText('Fully split')).toBeVisible();
				}
			);

			await step(
				'a saved split shows the memos its lines have, while an empty memo stays behind Add memo',
				async () => {
					await page.keyboard.press('Escape');
					await page
						.getByRole('alertdialog', { name: 'Discard changes' })
						.getByRole('button', { name: 'Discard' })
						.click();
					await expect(dialog).toBeHidden();
					await page.getByRole('searchbox', { name: 'Search' }).fill('Warehouse');
					await page
						.getByRole('button', { name: /^Sample Warehouse Club/ })
						.first()
						.click();
					const editing = page.getByRole('dialog', { name: 'Edit Transaction' });
					await choose(editing.getByLabel('Category or Transfer'), 'Groceries');
					await editing.getByRole('button', { name: /^Save/ }).click();
					const remove = page.getByRole('alertdialog', { name: 'Remove split lines' });
					await expect(remove).toContainText('Split lines 2 → 0');
					await remove.getByRole('button', { name: 'Cancel' }).click();
					await editing.getByRole('button', { name: 'Split', exact: true }).click();
					await expect(editing.getByLabel('Line 1 memo')).toHaveValue('Pantry restock');
					await expect(editing.getByLabel('Line 2 memo')).toHaveValue('Birthday present');
					await expect(editing.getByLabel('Memo', { exact: true })).toHaveCount(0);
					await expect(
						editing.getByRole('button', { name: 'Add memo', exact: true })
					).toBeVisible();
					await editing.getByRole('button', { name: 'Add line' }).click();
					await expect(editing.getByLabel('Line 3 memo')).toHaveCount(0);
					await expect(editing.getByRole('button', { name: 'Add memo to line 3' })).toBeVisible();
				}
			);
			await step(
				'a confirmation for two lines cannot remove a third line saved in another tab',
				async () => {
					const editing = page.getByRole('dialog', { name: 'Edit Transaction' });
					const category = editing.getByLabel('Category or Transfer');
					const save = editing.getByRole('button', { name: 'Save', exact: true });
					await editing.getByRole('button', { name: 'Remove line 3' }).click();
					await choose(category, 'Groceries');
					await save.click();
					const remove = page.getByRole('alertdialog', { name: 'Remove split lines' });
					await expect(remove).toContainText('Split lines 2 → 0');

					const other = await page.context().newPage();
					await withCleanup(
						async () => {
							await other.goto('/');
							await openAccount(other, 'Card');
							await other.getByRole('searchbox', { name: 'Search' }).fill('Warehouse');
							await other.getByRole('button', { name: /^Sample Warehouse Club/ }).click();
							const editor = other.getByRole('dialog');
							await editor.getByLabel('Line 1 amount').fill('50.15');
							await editor.getByRole('button', { name: 'Add line' }).click();
							await choose(editor.getByLabel('Line 3 Category'), 'Coffee');
							await editor.getByLabel('Line 3 amount').fill('4');
							await editor.getByRole('button', { name: 'Add memo to line 3' }).click();
							await editor.getByLabel('Line 3 memo').fill('Espresso');
							await editor.getByRole('button', { name: 'Save', exact: true }).click();
							await expect(editor).toBeHidden();
						},
						async () => {
							await other.close();
						}
					);

					const confirm = remove.getByRole('button', { name: 'Save' });
					await expect(remove).toContainText('Split lines 2 → 0');
					await confirm.click();
					await expect(editing.getByRole('alert')).toHaveText('Transaction: Changed elsewhere');
					await save.click();
					await expect(remove).toContainText('Split lines 2 → 0');
					await remove.getByRole('button', { name: 'Cancel' }).click();
					await page.keyboard.press('Escape');
					await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();
					await expect(editing).toBeHidden();
					await reloadOnceSaved(page);
					await page.getByRole('searchbox', { name: 'Search' }).fill('Warehouse');
					const warehouse = page.getByRole('button', { name: /^Sample Warehouse Club/ });
					await warehouse.click();
					await expect(editing.getByLabel('Line 1 amount')).toHaveValue('50.15');
					await expect(editing.getByLabel('Line 2 memo')).toHaveValue('Birthday present');
					await expect(editing.getByLabel('Line 3 Category')).toHaveText('Coffee');
					await expect(editing.getByLabel('Line 3 amount')).toHaveValue('4.00');
					await expect(editing.getByLabel('Line 3 memo')).toHaveValue('Espresso');
					await choose(category, 'Groceries');
					await save.click();
					await expect(remove).toContainText('Split lines 3 → 0');
					await confirm.click();
					await expect(editing).toBeHidden();
					await warehouse.click();
					await expect(category).toHaveText('Groceries');
					await expect(editing.getByLabel('Line 1 amount')).toHaveCount(0);
				}
			);
		}
	}
} satisfies Record<string, Journey>;
