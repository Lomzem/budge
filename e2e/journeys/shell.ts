import { expect, type Page } from '@playwright/test';

import { failQueryResult, withholdQueryResult } from '../heldResponse';
import { centerOf, expectNothingPastTheRightEdge, openBudget, type Journey } from './journey';

const PHONE = { width: 390, height: 844 };
const SECTIONS = ['Budget', 'Transactions', 'Bank', 'Settings'] as const;

const SECTION_CONTENT = {
	Budget: 'table',
	Transactions: 'table',
	Bank: 'button',
	Settings: 'button'
} as const;

interface LoadingWatch {
	sawLoading?: boolean;
}

function watchForLoading() {
	const watch = window as unknown as LoadingWatch;
	watch.sawLoading = false;
	const aStatusIsLoading = () =>
		[...document.querySelectorAll('[role="status"]')].some((status) =>
			/^Loading\b/.test(status.textContent.trim())
		);
	new MutationObserver(() => {
		if (aStatusIsLoading()) watch.sawLoading = true;
	}).observe(document.body, { subtree: true, childList: true, characterData: true });
}

function scrolledToTheEnd() {
	const { scrollTop, scrollHeight } = document.documentElement;
	return scrollTop + window.innerHeight >= scrollHeight - 1;
}

async function expectPhonePage(page: Page, heading: string) {
	await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
	await page.waitForLoadState('networkidle');
	await page.mouse.wheel(0, 20_000);
	await page.waitForLoadState('networkidle');
	await expect.poll(() => page.evaluate(scrolledToTheEnd)).toBe(true);
}

function sawLoading() {
	return (window as unknown as LoadingWatch).sawLoading === true;
}

export const shell = {
	navigate: {
		title:
			'the owner lands on the Budget, and the sidebar or the phone tab bar reaches all five Sections',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const sections = page.getByRole('navigation', { name: 'Sections', exact: true });
			const accounts = page.getByRole('navigation', { name: 'Accounts', exact: true });

			await step('sign-in lands on the Budget, beside the sidebar', async () => {
				await openBudget(page);
				await expect(sections).toBeVisible();
				await expect(accounts).toBeVisible();
				await expect(sections.getByRole('link', { name: /^Budget/ })).toHaveAttribute(
					'aria-current',
					'page'
				);
			});

			await step(
				'each sidebar Section opens its page with no Loading… and marks itself current',
				async () => {
					for (const name of SECTIONS) {
						const link = sections.getByRole('link', { name: new RegExp(`^${name}`) });
						await page.evaluate(watchForLoading);
						await link.click();
						await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
						await expect(link).toHaveAttribute('aria-current', 'page');
						await expect(
							page.getByRole('main').locator(SECTION_CONTENT[name]).first()
						).toBeVisible();
						expect(await page.evaluate(sawLoading), `${name} showed Loading…`).toBe(false);
					}
				}
			);

			await step(
				'returning to a Section shows its content at once, with no Loading… in between',
				async () => {
					for (const name of SECTIONS) {
						await page.evaluate(watchForLoading);
						await sections.getByRole('link', { name: new RegExp(`^${name}`) }).click();
						await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
						await expect(
							page.getByRole('main').locator(SECTION_CONTENT[name]).first()
						).toBeVisible();
						expect(await page.evaluate(sawLoading), `${name} showed Loading…`).toBe(false);
					}
				}
			);

			await step('a wheel over the Budget table or the sidebar scrolls the page', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await sections.getByRole('link', { name: /^Budget/ }).click();
				const table = page.getByRole('main').getByRole('table').first();
				for (const area of [table, sections]) {
					await expect(area).toBeVisible();
					await page.evaluate(() => {
						window.scrollTo(0, 0);
					});
					await area.hover({ position: { x: 40, y: 20 } });
					const before = await page.evaluate(() => window.scrollY);
					await page.mouse.wheel(0, 200);
					await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
				}
			});

			await step('on a 320 px phone the tab bar replaces the sidebar', async () => {
				await page.setViewportSize({ width: 320, height: 640 });
				await expect(accounts).toBeHidden();
				await expect(sections).toBeVisible();
			});

			await step(
				'each tab opens its Section with no sideways scroll, and an Account keeps Transactions current',
				async () => {
					for (const name of SECTIONS) {
						const tab = sections.getByRole('link', { name: new RegExp(`^${name}`) });
						await tab.click();
						await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
						await expect(tab).toHaveAttribute('aria-current', 'page');
						await expectNothingPastTheRightEdge(page);
					}
					await sections.getByRole('link', { name: /^Transactions/ }).click();
					await page.getByRole('button', { name: 'Switch Account, Transactions' }).click();
					await page
						.getByRole('navigation', { name: 'Accounts' })
						.getByRole('link', { name: /^Checking/ })
						.click();
					await expect(
						page.getByRole('heading', { level: 1, name: 'Checking', exact: true })
					).toBeVisible();
					await expect(sections.getByRole('link', { name: /^Transactions/ })).toHaveAttribute(
						'aria-current',
						'true'
					);
				}
			);
		}
	},
	'bank-count': {
		title: 'the sidebar links and each Transactions count stay in place as the other count changes',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			const changes = await withholdQueryResult(page, 'transactions/functions:bankChangeCount');
			const sidebar = page.getByRole('navigation', { name: 'Sections', exact: true });
			const links = SECTIONS.map((name) =>
				sidebar.getByRole('link', { name: new RegExp(`^${name}`) })
			);
			const positions = () => Promise.all(links.map((link) => link.boundingBox()));
			const before = await step('open Bank before the count arrives', async () => {
				await page.goto('/bank');
				await changes.received(0);
				await expect(
					sidebar.getByRole('link', { name: 'Transactions', exact: true })
				).toBeVisible();
				return positions();
			});

			const transactions = sidebar.getByRole('link', { name: /^Transactions/ });
			const name = 'Transactions 3 bank changes 4 Unapproved';
			const bankCount = transactions.getByText('3 changes', { exact: true });
			const unapproved = transactions.getByText(/^4\s*Unapproved$/);
			await step('show both counts and keep each link in place', async () => {
				changes.release();
				await expect(transactions).toHaveAccessibleName(name);
				await expect(bankCount).toBeVisible();
				await expect(unapproved).toBeVisible();
				expect(await positions()).toEqual(before);
				await page.setViewportSize({ width: 320, height: 640 });
				const tabs = page.getByRole('navigation', { name: 'Sections', exact: true });
				await expect(tabs.getByRole('link', { name, exact: true })).toBeVisible();
				await expectNothingPastTheRightEdge(page);
			});

			await step('Approve all and Undo leave the bank count in place', async () => {
				await page.setViewportSize({ width: 1280, height: 800 });
				await transactions.click();
				const bankPosition = await centerOf(bankCount);
				await page.getByRole('button', { name: 'Approve all 4' }).click();
				await expect(transactions).toHaveAccessibleName('Transactions 3 bank changes');
				expect(await centerOf(bankCount)).toEqual(bankPosition);
				await page.getByRole('button', { name: 'Undo', exact: true }).click();
				await expect(transactions).toHaveAccessibleName(name);
				expect(await centerOf(bankCount)).toEqual(bankPosition);
			});

			await step('resolving the bank changes leaves the Unapproved count in place', async () => {
				const unapprovedPosition = await centerOf(unapproved);
				for (const payee of ['GARDEN CENTER', 'STREAMING', 'GYM']) {
					await page.getByRole('button', { name: `Keep mine: SAMPLE ${payee}` }).click();
				}
				await expect(transactions).toHaveAccessibleName('Transactions 4 Unapproved');
				expect(await centerOf(unapproved)).toEqual(unapprovedPosition);
			});
		}
	},
	'cold-start': {
		title:
			'a Section opened before the shared data loads waits in the shell, then opens with no Loading… of its own',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const sidebar = page.getByRole('navigation', { name: 'Sections', exact: true });
			const heading = page.getByRole('heading', { level: 1, name: 'Settings', exact: true });
			const settings = await withholdQueryResult(page, 'cutover/functions:get');

			await step(
				'with Settings still loading, a switch to Settings shows only the shell',
				async () => {
					await page.goto('/transactions');
					await settings.resultsReachBrowser('auth/functions:whoami', 'accounts/functions:list');
					await sidebar.getByRole('link', { name: /^Settings/ }).click();
					await expect(page).toHaveURL(/\/settings$/);
					await page.evaluate(
						() =>
							new Promise((rendered) => {
								requestAnimationFrame(() => {
									rendered(undefined);
								});
							})
					);
					await expect(page.getByRole('main').getByRole('status')).toHaveText('Loading…');
					await expect(heading).toBeHidden();
				}
			);

			await step('once Settings loads, its page opens with its controls', async () => {
				settings.release();
				await expect(heading).toBeVisible();
				await expect(page.getByRole('group', { name: 'Cutover date', exact: true })).toBeVisible();
				await expect(page.getByRole('status').filter({ hasText: /^Loading/ })).toHaveCount(0);
			});
		}
	},
	'failed-query': {
		title: 'when a query every Section reads fails, the app says so instead of loading forever',
		fixture: 'budget-with-accounts',
		run: async (page, { step }) => {
			const settings = await failQueryResult(page, 'cutover/functions:get');

			await step('Budge reports the failure in place of every Section', async () => {
				await page.goto('/');
				await expect(page.getByRole('alert')).toHaveText('Server: Unreachable');
				await expect(page.getByRole('status').filter({ hasText: /^Loading/ })).toHaveCount(0);
			});

			await step(
				'a failure the server explains names its cause without the server prose',
				async () => {
					settings.withErrorData({
						code: 'NOT_FOUND',
						reason: 'not_found',
						field: 'budget',
						message: 'Server prose that stays on the wire.'
					});
					await page.goto('/bank');
					await expect(page.getByRole('alert')).toHaveText('Budget: Not found');
					await expect(page.getByRole('heading', { name: 'Bank' })).toHaveCount(0);
				}
			);
		}
	},
	'phone-pages': {
		title: 'on a 390 px phone Budget and Transactions load and scroll without moving',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			await page.setViewportSize(PHONE);
			await step('Budget loads in place and scrolls to its end', async () => {
				await page.goto('/');
				await expectPhonePage(page, 'Budget');
			});
			await step('Transactions loads in place and scrolls to its end', async () => {
				await page.goto('/transactions');
				await expectPhonePage(page, 'Transactions');
			});
		}
	},
	'phone-bank-settings': {
		title: 'on a 390 px phone Bank and Settings load and scroll without moving',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			await page.setViewportSize(PHONE);
			await step('Bank loads in place and scrolls to its end', async () => {
				await page.goto('/bank');
				await expectPhonePage(page, 'Bank');
			});
			await step('Settings loads in place and scrolls to its end', async () => {
				await page.goto('/settings');
				await expectPhonePage(page, 'Settings');
			});
		}
	},
	'phone-register': {
		title: 'on a 390 px phone an Account register loads and scrolls without moving',
		fixture: 'bank-sync',
		run: async (page, { step }) => {
			await page.setViewportSize(PHONE);
			await step('the Checking register loads in place and scrolls to its end', async () => {
				await page.goto('/transactions');
				await page.getByRole('button', { name: 'Switch Account, Transactions' }).click();
				await page
					.getByRole('navigation', { name: 'Accounts' })
					.getByRole('link', { name: /^Checking/ })
					.click();
				await expectPhonePage(page, 'Checking');
			});
		}
	}
} satisfies Record<string, Journey>;
