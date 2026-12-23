import { test as base, type BrowserContext } from '@playwright/test';
import * as Result from 'effect/Result';

import { findFixture, type FixtureName } from '../scripts/app/fixtures';
import { withCleanup } from '../scripts/local/cleanup';
import { signInAsTestUser } from '../scripts/local/clerk';
import { resetTestData } from '../scripts/local/test-data';
import { backendFor, workersReady, type WorkerBackend } from './backends';
import { journeys } from './journeys';
import { heaviestFirst } from './shards';

export { expect, type Download, type Locator, type Page } from '@playwright/test';

type WorkerState = Awaited<ReturnType<BrowserContext['storageState']>>;

export const queue = journeys.toSorted((a, b) => heaviestFirst(a.name, b.name));

interface SignedInWorker {
	backend: WorkerBackend;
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
	parallelIndex: number,
	grep: RegExp | RegExp[],
	grepInvert: RegExp | RegExp[] | null
): FixtureName | undefined {
	const matching = queue.filter((journey) => {
		const title = `e2e/journeys.test.ts ${journey.name} ${journey.title} `;
		return (
			matchesPattern(title, grep) && (grepInvert === null || !matchesPattern(title, grepInvert))
		);
	});
	return matching[parallelIndex]?.fixture;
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
	launchOptions: [
		async ({ launchOptions }, use) => {
			await workersReady();
			await use(launchOptions);
		},
		{ scope: 'worker', timeout: 150_000 }
	],
	seeded: [
		async ({ fixture: name, signedIn }, use) => {
			const fixture = findFixture(name);
			if (fixture === undefined) throw new Error(`No fixture named ${name}.`);
			if (!signedIn.consumePreseeded(name)) {
				const { dir, convexUrl } = signedIn.backend;
				await resetTestData(dir, convexUrl, fixture.convexFunctionsToRun);
			}
			await use(undefined);
		},
		{ auto: true, timeout: 120_000 }
	],
	signedIn: [
		async ({ browser }, use, workerInfo) => {
			const email = process.env.E2E_CLERK_USER_EMAIL;
			const backend = backendFor(workerInfo);
			const { dir, convexUrl, baseURL } = backend;
			if (!email || !/^http:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(baseURL))
				throw new Error('A local preview and a Clerk test user are required.');
			const firstFixtureName = firstJourneyFixture(
				workerInfo.parallelIndex,
				effectiveGrep(workerInfo.config.grep),
				workerInfo.config.grepInvert
			);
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
					? resetTestData(dir, convexUrl, firstFixture.convexFunctionsToRun)
					: Promise.resolve()
			]);
			let preseeded: FixtureName | undefined = firstFixture ? firstFixtureName : undefined;
			await use({
				backend,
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
	baseURL: async ({ signedIn }, use) => {
		await use(signedIn.backend.baseURL);
	},
	storageState: async ({ signedIn }, use) => {
		await use(signedIn.storageState);
	}
});
