import { defineConfig } from '@playwright/test';

import { journeyTimeZone, useJourneyTimeZone } from './e2e/journeys/timeZone';

useJourneyTimeZone();

const port = Number(process.env.E2E_PREVIEW_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535)
	throw new Error('E2E_PREVIEW_PORT must be an integer from 1 to 65535.');

const channel = process.env.E2E_BROWSER_CHANNEL;
const prebuilt = process.env.E2E_PREBUILT === '1';
const owned = process.env.E2E_OWN_PREVIEW === '1';
const ownedPrebuilt = owned && prebuilt;
const baseURL = `http://${ownedPrebuilt ? '127.0.0.1' : 'localhost'}:${String(port)}`;

export default defineConfig({
	testDir: 'e2e',
	testMatch: 'journeys.test.ts',
	outputDir: 'test-results/playwright',
	globalSetup: './e2e/global.setup.ts',
	forbidOnly: !!process.env.CI,

	fullyParallel: true,
	workers: 1,
	use: { timezoneId: journeyTimeZone, baseURL, ...(channel ? { channel } : {}) },
	reporter: process.env.CI ? 'github' : 'list',
	webServer: {
		command: `${prebuilt ? '' : 'bun run build && '}bun scripts/local/preview.ts ${String(port)}`,
		...(ownedPrebuilt
			? { wait: { stdout: new RegExp(`^  ➜  Local:   ${RegExp.escape(baseURL)}/\\r?\\n`, 'm') } }
			: { port }),
		reuseExistingServer: !process.env.CI && !owned
	}
});
