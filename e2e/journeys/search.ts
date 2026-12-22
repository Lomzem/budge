import { expect, type Locator, type Page } from '@playwright/test';

import { addDays, formatDate, localToday } from '../../src/lib/shared/domain/date';
import { choose, expectNothingPastTheRightEdge, reloadOnceSaved, type Journey } from './journey';

async function openAllAccounts(page: Page) {
	await page.goto('/transactions');
	await expect(
		page.getByRole('heading', { level: 1, name: 'Transactions', exact: true })
	).toBeVisible();
}

async function openFilters(page: Page) {
	const toggle = page.getByRole('button', { name: /^Filters\b/ });
	if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

async function expectVisibleValue(field: Locator, value: string) {
	const text = field.getByText(value, { exact: true });
	await expect(text).toBeVisible();
	await expect
		.poll(async () => {
			const trigger = await field.evaluate((element) => {
				const box = element.getBoundingClientRect();
				return {
					left: box.left,
					right: box.right,
					top: box.top,
					bottom: box.bottom,
					overflow: Math.max(
						element.scrollWidth - element.clientWidth,
						element.scrollHeight - element.clientHeight
					)
				};
			});
			return text.evaluate((element, host) => {
				const clipped = (mode: string) => ['hidden', 'clip', 'auto', 'scroll'].includes(mode);
				const range = document.createRange();
				range.selectNodeContents(element);
				const rendered = range.getBoundingClientRect();
				const inner = element.getBoundingClientRect();
				const left = Math.min(rendered.left, inner.left);
				const right = Math.max(rendered.right, inner.right);
				const top = Math.min(rendered.top, inner.top);
				const bottom = Math.max(rendered.bottom, inner.bottom);
				let clip = Math.max(
					host.overflow,
					element.scrollWidth - element.clientWidth,
					element.scrollHeight - element.clientHeight,
					host.left - left,
					right - host.right,
					host.top - top,
					bottom - host.bottom
				);
				for (let box = element.parentElement; box !== null; box = box.parentElement) {
					const style = getComputedStyle(box);
					const rect = box.getBoundingClientRect();
					if (clipped(style.overflowX)) clip = Math.max(clip, rect.left - left, right - rect.right);
					if (clipped(style.overflowY)) clip = Math.max(clip, rect.top - top, bottom - rect.bottom);
				}
				return clip;
			}, trigger);
		})
		.toBeLessThanOrEqual(1);
}

async function listedDates(page: Page) {
	return await page
		.getByRole('table')
		.getByRole('button', { name: /edit Transaction on/ })
		.evaluateAll((buttons) =>
			buttons.map((button) => (button.getAttribute('aria-label') ?? '').split(' on ').at(-1) ?? '')
		);
}

async function listedRows(page: Page) {
	return await page
		.getByRole('table')
		.getByRole('button', { name: /edit Transaction on/ })
		.evaluateAll((buttons) =>
			buttons.map((button) => ({
				payee: button.firstElementChild?.textContent.trim() ?? '',
				date: (button.getAttribute('aria-label') ?? '').split(' on ').at(-1) ?? ''
			}))
		);
}

async function datesOnceListed(
	page: Page,
	expected: (rows: { payee: string; date: string }[]) => boolean
) {
	let dates: string[] = [];
	await expect
		.poll(async () => {
			const rows = await listedRows(page);
			dates = rows.map((row) => row.date);
			return expected(rows);
		})
		.toBe(true);
	return dates;
}

async function listedPayees(page: Page) {
	return await page
		.getByRole('table')
		.getByRole('button', { name: /edit Transaction on/ })
		.evaluateAll((buttons) =>
			buttons.map((button) => button.firstElementChild?.textContent.trim() ?? '')
		);
}

export const search = {
	filters: {
		title:
			'search finds Transactions by Bank Text and split memo, and searchable Payee, Category and date-range filters narrow the list',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 1280, height: 800 });
			const searchbox = page.getByRole('searchbox', { name: 'Search' });
			let landlordId = '';

			await step(
				'search finds a Transaction by its Bank Text and a split by its line memo',
				async () => {
					await openAllAccounts(page);
					await page.keyboard.press('/');
					await expect(searchbox).toBeFocused();
					await expect(searchbox).toHaveAttribute('placeholder', /Bank Text/);
					const numberOnlyInTheMatchedCoffeesBankText = '0042';
					await searchbox.fill(numberOnlyInTheMatchedCoffeesBankText);
					await searchbox.press('Enter');
					await expect.poll(() => listedPayees(page)).toEqual(['Sample Coffee Shop']);
					await searchbox.press('Escape');
					await expect(searchbox).toHaveValue('');
					await expect(page).toHaveURL(/\/transactions$/);
					await searchbox.fill('birthday');
					await expect.poll(() => listedPayees(page)).toEqual(['Sample Warehouse Club']);
				}
			);

			await step(
				'typing on the Payee filter searches the Payees, and the pick narrows to that exact Payee while the search box stays empty',
				async () => {
					await searchbox.fill('');
					await openFilters(page);
					const payee = page.getByLabel('Payee', { exact: true });
					await payee.focus();
					await page.keyboard.type('land');
					const payeeSearch = page.getByRole('combobox', { name: 'Search Payees' });
					await expect(payeeSearch).toHaveValue('land');
					await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
						'Sample Landlord'
					]);
					await page.keyboard.press('Enter');
					await expect(payee).toHaveText('Sample Landlord');
					await expect(searchbox).toHaveValue('');
					await expect.poll(() => new URL(page.url()).searchParams.get('payee')).toMatch(/.+/);
					expect(new URL(page.url()).searchParams.get('q')).toBeNull();
					landlordId = new URL(page.url()).searchParams.get('payee') ?? '';
					await expect
						.poll(async () => new Set(await listedPayees(page)))
						.toEqual(new Set(['Sample Landlord']));
				}
			);

			await step(
				'the Category filter searches too; the split has no Category of its own, so its Gifts line lists it under Gifts',
				async () => {
					await choose(page.getByLabel('Payee', { exact: true }), 'Any Payee');
					const category = page.getByLabel('Category', { exact: true });
					await category.click();
					await page.getByRole('combobox', { name: 'Search Categories' }).fill('gif');
					await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Gifts']);
					await page.keyboard.press('Enter');
					await expect(category).toHaveText('Gifts');
					await expect.poll(() => listedPayees(page)).toContain('Sample Warehouse Club');
					const split = page.getByRole('row').filter({ hasText: 'Sample Warehouse Club' });
					await expect(split).toContainText('Gifts −$32.25');
					await expect(split).toContainText('−$86.40');
					await page.getByRole('button', { name: 'Remove Category: Gifts' }).click();
					await expect(category).toHaveText('Any Category');
					await expect(page.getByRole('button', { name: /^Filters\b/ })).toBeFocused();
				}
			);

			await step(
				'Last 30 days applies local bounds without date inputs; Custom dates reveals editable bounds and keeps arbitrary URL dates',
				async () => {
					const today = localToday();
					const inRange = new Set(
						Array.from({ length: 30 }, (_, back) => formatDate(addDays(today, -back)))
					);
					await choose(page.getByLabel('Category', { exact: true }), 'Any Category');
					const unapprovedAndUncategorizedSoNeverAGiftsRow = 'SAMPLE BOOKSHOP 0193';
					const everyDate = await datesOnceListed(
						page,
						(rows) =>
							rows.some((row) => row.payee === unapprovedAndUncategorizedSoNeverAGiftsRow) &&
							rows.some((row) => !inRange.has(row.date))
					);
					await choose(page.getByLabel('Dates', { exact: true }), 'Last 30 days');
					await expect(page.getByLabel('From', { exact: true })).toBeHidden();
					await expect(page.getByLabel('To', { exact: true })).toBeHidden();
					await expect
						.poll(() => new URL(page.url()).searchParams.get('from'))
						.toBe(addDays(today, -29));
					await expect.poll(() => new URL(page.url()).searchParams.get('to')).toBe(today);
					const recentDates = await datesOnceListed(
						page,
						(rows) => rows.length > 0 && rows.every((row) => inRange.has(row.date))
					);
					const lastFourDays = new Set(
						Array.from({ length: 4 }, (_, back) => formatDate(addDays(today, -back)))
					);
					const expectedCustomDates = recentDates.filter((date) => lastFourDays.has(date));
					expect(expectedCustomDates.length).toBeGreaterThan(0);
					expect(expectedCustomDates.length).toBeLessThan(recentDates.length);
					await choose(page.getByLabel('Dates', { exact: true }), 'Custom dates');
					const from = page.getByLabel('From', { exact: true });
					await expect(from).toHaveValue(addDays(today, -29));
					await expect(page.getByLabel('To', { exact: true })).toHaveValue(today);
					await from.fill(addDays(today, -3));
					await expect.poll(() => listedDates(page)).toEqual(expectedCustomDates);
					await from.fill(addDays(today, -29));
					await expect(from).toBeFocused();
					await from.fill(addDays(today, -3));
					await expect
						.poll(() => new URL(page.url()).searchParams.get('from'))
						.toBe(addDays(today, -3));
					await expect.poll(() => listedDates(page)).toEqual(expectedCustomDates);
					await reloadOnceSaved(page);
					await openFilters(page);
					await expect(from).toHaveValue(addDays(today, -3));
					await expect(page.getByLabel('Dates', { exact: true })).toHaveText('Custom dates');
					await expect.poll(() => listedDates(page)).toEqual(expectedCustomDates);
					await choose(page.getByLabel('Dates', { exact: true }), 'Any dates');
					await expect(from).toBeHidden();
					await expect.poll(() => listedDates(page)).toEqual(everyDate);
				}
			);

			await step('long filter values remain readable on desktop', async () => {
				const category = page.getByLabel('Category', { exact: true });
				const payee = page.getByLabel('Payee', { exact: true });
				await choose(category, 'Emergency Fund');
				await expectVisibleValue(category, 'Emergency Fund');
				await choose(payee, 'Sample Warehouse Club');
				await expectVisibleValue(payee, 'Sample Warehouse Club');
				await page.getByRole('button', { name: 'Clear search and filters' }).click();
			});

			await step('Clear search and filters resets them', async () => {
				await choose(page.getByLabel('Category', { exact: true }), 'Gifts');
				await page.getByRole('button', { name: 'Clear search and filters' }).click();
				await expect(page.getByLabel('Category', { exact: true })).toHaveText('Any Category');
			});

			await step(
				'a link whose filters name nothing Budge offers drops them and lists every Transaction',
				async () => {
					expect(landlordId).toBeTruthy();
					await page.goto(`/transactions?account=${landlordId}&category=123&payee=xyz&q=`);
					await expect(page.getByLabel('Payee', { exact: true })).toHaveText('Any Payee');
					await expect.poll(async () => (await listedPayees(page)).length).toBeGreaterThan(3);
					await expect(page).toHaveURL(/\/transactions$/);
					await expect(page.getByText("Budge couldn't load Transactions")).toHaveCount(0);
				}
			);

			await step(
				'after a reload, the filter chosen last is the one Back returns to from another Section',
				async () => {
					await openFilters(page);
					const payee = page.getByLabel('Payee', { exact: true });
					await choose(payee, 'Sample Landlord');
					await reloadOnceSaved(page);
					await openFilters(page);
					await expect(payee).toHaveText('Sample Landlord');
					await choose(payee, 'Sample Coffee Shop');
					await expect
						.poll(async () => new Set(await listedPayees(page)))
						.toEqual(new Set(['Sample Coffee Shop']));

					await page
						.getByRole('navigation', { name: 'Sections and Accounts' })
						.getByRole('link', { name: /^Budget/ })
						.click();
					await expect(
						page.getByRole('heading', { level: 1, name: 'Budget', exact: true })
					).toBeVisible();
					await page.goBack();
					await expect(payee).toHaveText('Sample Coffee Shop');
					await expect
						.poll(async () => new Set(await listedPayees(page)))
						.toEqual(new Set(['Sample Coffee Shop']));
				}
			);
		}
	},
	phone: {
		title:
			'the search and filters are labeled and fit a 320 px screen, and folded filters stay in view as plain removal controls',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			await page.setViewportSize({ width: 320, height: 640 });

			await step('Filters opens every labeled filter under the search', async () => {
				await openAllAccounts(page);
				const toggle = page.getByRole('button', { name: 'Filters', exact: true });
				await expect(page.getByLabel('Payee', { exact: true })).toBeHidden();
				await toggle.click();
				await expect(toggle).toHaveAttribute('aria-expanded', 'true');
				for (const label of ['Search', 'Account', 'Category', 'Payee', 'Dates']) {
					await expect(page.getByLabel(label, { exact: true })).toBeVisible();
				}
				const category = page.getByLabel('Category', { exact: true });
				const payee = page.getByLabel('Payee', { exact: true });
				const dates = page.getByLabel('Dates', { exact: true });
				await expectVisibleValue(category, 'Any Category');
				await choose(category, 'Emergency Fund');
				await expectVisibleValue(category, 'Emergency Fund');
				await choose(payee, 'Sample Warehouse Club');
				await expectVisibleValue(payee, 'Sample Warehouse Club');
				await choose(category, 'Any Category');
				await choose(payee, 'Any Payee');
				await expect(page.getByLabel('From', { exact: true })).toBeHidden();
				await choose(dates, 'Last 30 days');
				await choose(dates, 'Custom dates');
				await expectVisibleValue(dates, 'Custom dates');
				const today = localToday();
				const from = page.getByLabel('From', { exact: true });
				const to = page.getByLabel('To', { exact: true });
				await expect(from).toHaveValue(addDays(today, -29));
				await expect(to).toHaveValue(today);
				await from.fill(addDays(today, -7));
				await expect(from).toBeFocused();
				await expect
					.poll(() => new URL(page.url()).searchParams.get('from'))
					.toBe(addDays(today, -7));
				await expectNothingPastTheRightEdge(page);
				await choose(page.getByLabel('Dates', { exact: true }), 'Any dates');
				await expect(page.getByLabel('From', { exact: true })).toBeHidden();
			});

			await step('search works with nothing scrolling sideways', async () => {
				await page.getByRole('searchbox', { name: 'Search' }).fill('0042');
				await expect.poll(() => listedPayees(page)).toEqual(['Sample Coffee Shop']);
				await expectNothingPastTheRightEdge(page);
				await page.getByRole('searchbox', { name: 'Search' }).fill('');
			});

			await step(
				'with Filters folded, each active filter stays in view as a removal control that the Filters count matches',
				async () => {
					await choose(page.getByLabel('Payee', { exact: true }), 'Sample Landlord');
					await choose(page.getByLabel('Dates', { exact: true }), 'This year');
					const toggle = page.getByRole('button', { name: /^Filters\b/ });
					await toggle.click();
					await expect(toggle).toHaveAttribute('aria-expanded', 'false');
					await expect(page.getByLabel('Payee', { exact: true })).toBeHidden();
					const controls = page.getByRole('list', { name: 'Active filters' }).getByRole('button');
					await expect(controls).toHaveCount(2);
					await expect(controls.nth(0)).toHaveAccessibleName('Remove Payee: Sample Landlord');
					await expect(controls.nth(1)).toHaveAccessibleName('Remove Dates: This year');
					await expect(toggle).toHaveText(/2$/);
					await expect
						.poll(async () => new Set(await listedPayees(page)))
						.toEqual(new Set(['Sample Landlord']));
					await expectNothingPastTheRightEdge(page);
				}
			);

			await step(
				'removing a filter drops just that filter and moves focus to the next control, then to Filters',
				async () => {
					const controls = page.getByRole('list', { name: 'Active filters' }).getByRole('button');
					const toggle = page.getByRole('button', { name: /^Filters\b/ });
					await controls.first().click();
					await expect(controls).toHaveCount(1);
					await expect(controls.first()).toHaveAccessibleName('Remove Dates: This year');
					await expect(controls.first()).toBeFocused();
					await expect.poll(() => new URL(page.url()).searchParams.get('payee')).toBeNull();
					await expect.poll(async () => new Set(await listedPayees(page)).size).toBeGreaterThan(1);
					await page.keyboard.press('Enter');
					await expect(page.getByRole('list', { name: 'Active filters' })).toBeHidden();
					await expect(toggle).toBeFocused();
					await expect.poll(() => new URL(page.url()).searchParams.get('from')).toBeNull();
					await expect(page.getByRole('button', { name: 'Clear search and filters' })).toHaveCount(
						0
					);
				}
			);
		}
	}
} satisfies Record<string, Journey>;
