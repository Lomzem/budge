import { expect, type Locator, type Page } from '@playwright/test';

import { centerOf, tap, touchscreen } from './journey';

const OPERATORS: Readonly<Record<string, string>> = {
	'+': 'Add',
	'−': 'Subtract',
	'×': 'Multiply',
	'÷': 'Divide',
	'.': 'Decimal point'
};

export function assignedCell(page: Page, category: string) {
	return page.getByRole('button', { name: `Assigned for ${category}`, exact: true });
}

export function keypadOn(page: Page) {
	const dock = page.getByRole('dialog', { name: /^Assigned for / });
	const key = (name: string) => dock.getByRole('button', { name, exact: true });
	const result = dock.getByRole('status');

	async function spell(keys: string) {
		for (const typed of keys) await tap(page, key(OPERATORS[typed] ?? typed));
	}

	return {
		dock,
		key,
		result,
		spell,
		expression: (text: string) => dock.getByText(text, { exact: true }),
		async open(cell: Locator) {
			await tap(page, cell);
			await expect(cell).toHaveAttribute('aria-expanded', 'true');
			await expect(dock).toBeFocused();
		},
		async assign(cell: Locator, keys: string) {
			await tap(page, cell);
			await spell(keys);
			await tap(page, key('Done'));
			await expect(dock).toHaveCount(0);
		},
		async pressTogether(first: string, second: string) {
			await key(first).scrollIntoViewIfNeeded();
			const [one, two] = [await centerOf(key(first)), await centerOf(key(second))];
			const screen = await touchscreen(page);
			await screen.touch('touchStart', [{ id: 1, x: one.x, y: one.y }]);
			await screen.touch('touchStart', [
				{ id: 1, x: one.x, y: one.y },
				{ id: 2, x: two.x, y: two.y }
			]);
			await screen.touch('touchEnd', [{ id: 2, x: two.x, y: two.y }]);
			await screen.touch('touchEnd', []);
			await screen.detach();
		}
	};
}
