import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { fakeCheckout, removeFakeCheckouts } from '../test-support';
import { processGroupAlive } from './processes';

afterEach(removeFakeCheckouts);

test('a failed shard build stops the primary without booting another backend or publishing results', () => {
	checkBuildFailure('exit 7', 1);
});

test('when a build fails during secondary startup both backends stop without testing or publishing', () => {
	checkBuildFailure('bun build.js', 2);
});

function checkBuildFailure(build: string, expectedStarts: number) {
	const cwd = fakeCheckout({
		'.gitignore': 'node_modules/\ntmp/\n',
		'package.json': JSON.stringify({ scripts: { build } }),
		'build.js': `
			import { readFileSync } from 'node:fs';
			const deadline = Date.now() + 5000;
			while (readFileSync(process.env.STARTS, 'utf8').trim().split('\\n').length < 2 && Date.now() < deadline)
				await Bun.sleep(20);
			process.exit(7);
		`,
		'convex/auth.config.ts': '',
		'node_modules/.bin/playwright': `#!/bin/sh
			if [ "$1" = install ]; then exit 0; fi
			if [ "$2" = --list ]; then
				echo '${JSON.stringify(Array.from({ length: 20 }, (_, i) => 'feature/case-' + String(i)))}' > discovered.json
				exit 0
			fi
			touch "$STARTS.tests"
		`,
		'node_modules/convex/package.json': '{}',
		'node_modules/convex/bin/main.js': `
			import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
			if (process.argv[2] !== 'dev') process.exit(0);
			appendFileSync(process.env.STARTS, process.ppid + '\\n');
			const cloud = Number(process.argv[process.argv.indexOf('--local-cloud-port') + 1]);
			mkdirSync('.convex/local/default', { recursive: true });
			writeFileSync('.convex/local/default/config.json', JSON.stringify({
				deploymentName: 'anonymous-test', ports: { cloud }, adminKey: 'invented'
			}));
			writeFileSync('.env.local', 'CONVEX_DEPLOYMENT=anonymous:anonymous-test\\nPUBLIC_CONVEX_URL=http://127.0.0.1:' + cloud);
			console.log('Convex functions ready');
			setTimeout(() => process.exit(1), 10000);
		`,
		'tmp/starts': '',
		'run.js': `
			globalThis.fetch = async () => Response.json({ email_addresses: [{ email_address: 'test@example.invalid' }] });
			await import('./e2e/run-local.ts');
		`
	});
	chmodSync(join(cwd, 'node_modules/.bin/playwright'), 0o700);
	for (const path of ['scripts/local', 'e2e/run-local.ts', 'e2e/shards.ts', 'e2e/median-ms.json'])
		cpSync(path, join(cwd, path), { recursive: true });
	const tmp = join(cwd, 'tmp');
	const result = spawnSync('bun', ['--no-env-file', 'run.js'], {
		cwd,
		encoding: 'utf8',
		env: {
			PATH: process.env.PATH,
			HOME: cwd,
			CI: '1',
			E2E_SHARD: '10',
			TMPDIR: tmp,
			STARTS: join(tmp, 'starts'),
			GITHUB_OUTPUT: join(tmp, 'results'),
			PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_' + Buffer.from('example.invalid$').toString('base64'),
			CLERK_SECRET_KEY: 'sk_test_invented',
			CLERK_JWT_ISSUER_DOMAIN: 'https://example.invalid',
			E2E_CLERK_USER_ID: 'user_test',
			E2E_CLERK_USER_EMAIL: 'test@example.invalid'
		}
	});
	expect(result.status).toBe(1);
	expect(result.stderr).toContain('Failed: run build');
	const starts = readFileSync(join(tmp, 'starts'), 'utf8').trim().split('\n');
	expect(starts).toHaveLength(expectedStarts);
	for (const pid of starts) {
		expect(pid).toMatch(/^\d+$/);
		expect(processGroupAlive(Number(pid))).toBe(false);
	}
	expect(readdirSync(tmp)).toEqual(['starts']);
}
