import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { preinstalledBrowserChannel } from './browser';

test('only a hosted Linux runner with Chrome installed skips the browser download', ({
	onTestFinished
}) => {
	const dir = mkdtempSync(join(tmpdir(), 'budge-browser-'));
	onTestFinished(() => {
		rmSync(dir, { recursive: true, force: true });
	});
	const chrome = join(dir, 'chrome');
	expect(preinstalledBrowserChannel(true, chrome)).toBeUndefined();
	writeFileSync(chrome, '');
	expect(preinstalledBrowserChannel(true, chrome)).toBe('chrome');
	expect(preinstalledBrowserChannel(false, chrome)).toBeUndefined();
});
