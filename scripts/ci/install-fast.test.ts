import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { fakeCheckout, hermeticEnv, removeFakeCheckouts } from '../test-support';

afterEach(removeFakeCheckouts);

test('Fast rejects weak integrity on a transitive dependency before installing anything', () => {
	const env = hermeticEnv();
	const weakenIntegrity = `
		const lock = Bun.JSONC.parse(await Bun.file('bun.lock').text());
		lock.packages.tinypool[3] = 'sha1-AAAAAAAAAAAAAAAAAAAAAAAAAAA=';
		console.log(JSON.stringify(lock));
	`;
	const lock = execFileSync('bun', ['--no-env-file', '-e', weakenIntegrity], {
		encoding: 'utf8',
		env
	});
	const cwd = fakeCheckout({
		'package.json': readFileSync('package.json', 'utf8'),
		'bun.lock': lock
	});
	cpSync('patches', join(cwd, 'patches'), { recursive: true });
	const result = spawnSync('bun', ['--no-env-file', resolve('scripts/ci/install-fast.mjs')], {
		cwd,
		encoding: 'utf8',
		env: {
			...env,
			BUN_INSTALL_CACHE_DIR: join(cwd, 'cache')
		}
	});
	expect(result.status).toBe(1);
	expect(result.stderr).toContain('Fast cannot install the original locked package tinypool@');
	expect(existsSync(join(cwd, 'node_modules'))).toBe(false);
	expect(readFileSync(join(cwd, 'bun.lock'), 'utf8')).toBe(lock);
});
