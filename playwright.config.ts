import { defineConfig } from '@playwright/test';

import { workerBackends } from './e2e/backends';
import { journeyTimeZone, useJourneyTimeZone } from './e2e/journeys/timeZone';

useJourneyTimeZone();

const port = Number(process.env.E2E_PREVIEW_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
	throw new Error('E2E_PREVIEW_PORT must be an integer from 1 to 65535.');

const preview = 'bun scripts/local/preview.ts ';
const backends = workerBackends();

export default defineConfig({
	testDir: 'e2e',
	testMatch: 'journeys.test.ts',
	outputDir: 'test-results/playwright',
	globalSetup: './e2e/global.setup.ts',
	forbidOnly: !!process.env.CI,

	fullyParallel: true,
	workers: 1,
	use: {
		timezoneId: journeyTimeZone,
		baseURL: backends?.[0]?.baseURL ?? `http://localhost:${String(port)}`
	},
	reporter: process.env.CI ? 'github' : 'list',
	webServer: backends?.map(({ convexUrl, baseURL }) => ({
		command: preview + new URL(baseURL).port,
		env: { PUBLIC_CONVEX_URL: convexUrl },
		wait: { stdout: new RegExp(`^  ➜  Local:   ${RegExp.escape(baseURL)}/\\r?\\n`, 'm') }
	})) ?? {
		command: 'bun run build && ' + preview + String(port),
		port,
		reuseExistingServer: !process.env.CI
	}
});
