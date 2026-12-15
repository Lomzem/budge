import { test as base, type BrowserContext } from '@playwright/test';

import { findFixture, type FixtureName } from '../scripts/app/fixtures';
import { signInAsTestUser } from '../scripts/local/clerk';
import { resetTestData } from '../scripts/local/test-data';

export { expect, type Download, type Locator, type Page } from '@playwright/test';

type WorkerState = Awaited<ReturnType<BrowserContext['storageState']>>;

export const test = base.extend<
	{ fixture: FixtureName; seeded: undefined },
	{ signedIn: WorkerState }
>({
	fixture: ['budget-with-accounts', { option: true }],
	seeded: [
		async ({ fixture: name }, use, testInfo) => {
			if (testInfo.config.workers !== 1)
				throw new Error('E2E tests share a backend; run with --workers=1.');
			const fixture = findFixture(name);
			if (fixture === undefined) throw new Error(`No fixture named ${name}.`);
			await resetTestData(
				process.cwd(),
				process.env.PUBLIC_CONVEX_URL ?? '',
				fixture.convexFunctionsToRun
			);
			await use(undefined);
		},
		{ auto: true, timeout: 120_000 }
	],
	signedIn: [
		async ({ browser }, use, workerInfo) => {
			const email = process.env.E2E_CLERK_USER_EMAIL;
			const baseURL = workerInfo.project.use.baseURL;
			if (!email || !baseURL || !/^http:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(baseURL))
				throw new Error('A local preview and a Clerk test user are required.');
			const context = await browser.newContext({ baseURL });
			let state: WorkerState;
			try {
				const page = await context.newPage();
				await signInAsTestUser(page, email);
				await page.goto('/');
				state = await context.storageState();
			} finally {
				await context.close();
			}
			await use(state);
		},
		{ scope: 'worker' }
	],
	storageState: async ({ signedIn }, use) => {
		await use(signedIn);
	}
});
