import { test as base, type BrowserContext } from '@playwright/test';
import * as Result from 'effect/Result';

import { findFixture, type FixtureName } from '../scripts/app/fixtures';
import { withCleanup } from '../scripts/local/cleanup';
import { signInAsTestUser } from '../scripts/local/clerk';
import { resetTestData } from '../scripts/local/test-data';
import { journeys } from './journeys';

export { expect, type Download, type Locator, type Page } from '@playwright/test';

type WorkerState = Awaited<ReturnType<BrowserContext['storageState']>>;

interface SignedInWorker {
	storageState: WorkerState;
	consumePreseeded: (name: FixtureName) => boolean;
}

function matchesPattern(title: string, pattern: RegExp | RegExp[]): boolean {
	const patterns = Array.isArray(pattern) ? pattern : [pattern];
	return patterns.some((regex) => {
		regex.lastIndex = 0;
		return regex.test(title);
	});
}

function firstJourneyFixture(
	grep: RegExp | RegExp[],
	grepInvert: RegExp | RegExp[] | null
): FixtureName | undefined {
	for (const journey of journeys) {
		const title = `e2e/journeys.test.ts ${journey.name} ${journey.title} `;
		if (!matchesPattern(title, grep)) continue;
		if (grepInvert !== null && matchesPattern(title, grepInvert)) continue;
		return journey.fixture;
	}
	return undefined;
}

function effectiveGrep(fallback: RegExp | RegExp[]): RegExp | RegExp[] {
	const raw = process.env.E2E_GREP;
	if (!raw) return fallback;
	return Result.getOrElse(
		Result.try(() => new RegExp(raw)),
		() => fallback
	);
}

export const test = base.extend<
	{ fixture: FixtureName; seeded: undefined },
	{ signedIn: SignedInWorker }
>({
	fixture: ['budget-with-accounts', { option: true }],
	seeded: [
		async ({ fixture: name, signedIn }, use, testInfo) => {
			if (testInfo.config.workers !== 1)
				throw new Error('E2E tests share a backend; run with --workers=1.');
			const fixture = findFixture(name);
			if (fixture === undefined) throw new Error(`No fixture named ${name}.`);
			if (!signedIn.consumePreseeded(name)) {
				await resetTestData(
					process.cwd(),
					process.env.PUBLIC_CONVEX_URL ?? '',
					fixture.convexFunctionsToRun
				);
			}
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
			const firstFixtureName =
				workerInfo.config.workers === 1
					? firstJourneyFixture(effectiveGrep(workerInfo.config.grep), workerInfo.config.grepInvert)
					: undefined;
			const firstFixture = firstFixtureName ? findFixture(firstFixtureName) : undefined;
			const signIn = async (): Promise<WorkerState> => {
				const context = await browser.newContext({ baseURL });
				return withCleanup(
					async () => {
						const page = await context.newPage();
						await signInAsTestUser(page, email);
						return await context.storageState();
					},
					() => context.close()
				);
			};
			const [storageState] = await Promise.all([
				signIn(),
				firstFixture
					? resetTestData(
							process.cwd(),
							process.env.PUBLIC_CONVEX_URL ?? '',
							firstFixture.convexFunctionsToRun
						)
					: Promise.resolve()
			]);
			let preseeded: FixtureName | undefined = firstFixture ? firstFixtureName : undefined;
			await use({
				storageState,
				consumePreseeded(name) {
					const matched = preseeded === name;
					preseeded = undefined;
					return matched;
				}
			});
		},
		{ scope: 'worker', timeout: 120_000 }
	],
	storageState: async ({ signedIn }, use) => {
		await use(signedIn.storageState);
	}
});
