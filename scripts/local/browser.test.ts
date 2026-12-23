import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { headlessShellInstalled } from './browser';

function installLocation(browsersPath: string) {
	const plan = execFileSync(
		'node_modules/.bin/playwright',
		['install', '--only-shell', '--dry-run', 'chromium'],
		{ encoding: 'utf8', env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersPath } }
	);
	const location = /headless shell[^\n]*\n\s*Install location:\s*(\S+)/i.exec(plan)?.[1];
	if (!location) throw new Error('Missing headless shell install location.');
	return location;
}

test('only a complete headless shell of the installed Playwright skips the download', ({
	onTestFinished
}) => {
	const browsers = mkdtempSync(join(tmpdir(), 'budge-browser-'));
	onTestFinished(() => {
		rmSync(browsers, { recursive: true, force: true });
	});
	expect(headlessShellInstalled(join(browsers, 'missing'))).toBe(false);
	const stale = join(browsers, 'chromium_headless_shell-1');
	mkdirSync(stale);
	writeFileSync(join(stale, 'INSTALLATION_COMPLETE'), '');
	const current = installLocation(browsers);
	mkdirSync(current);
	expect(headlessShellInstalled(browsers)).toBe(false);
	writeFileSync(join(current, 'INSTALLATION_COMPLETE'), '');
	expect(headlessShellInstalled(browsers)).toBe(true);
});
