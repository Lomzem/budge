import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { findCheckout, requireInstalled } from '../scripts/local/checkout';
import { loadCredentials, testUserProblem } from '../scripts/local/credentials';
import { inheritedEnvWithoutDeploymentSettings, readEnvFile } from '../scripts/local/env-file';
import { exitCode } from '../scripts/local/processes';
import { redact, redactInto } from '../scripts/local/redaction';
import { withTestBackend } from '../scripts/local/test-backend';
import { partition, readPassed } from './shards';

async function main() {
	const { checkout, mainCheckout } = findCheckout();
	requireInstalled(checkout);
	const credentials = loadCredentials(mainCheckout);
	const owners = [
		process.env.BUDGE_OWNER_SUBJECT,
		readEnvFile(join(mainCheckout, '.env.local')).get('BUDGE_OWNER_SUBJECT')
	];
	if (owners.includes(credentials.E2E_CLERK_USER_ID))
		throw new Error('Use a separate Clerk test user.');
	const shard = process.env.E2E_SHARD;
	const args = process.argv.slice(2);
	if (shard && args.length) throw new Error('CI shards cannot filter journeys.');
	const start = performance.now();
	let done = start;
	let report: string | undefined;
	function phase(name: string, since: number) {
		if (shard) console.log('phase', name, Math.round(performance.now() - since));
	}
	await withTestBackend(checkout, 'e2e', credentials, async ({ dir, ports, ready }) => {
		phase('checkout', start);
		const setup = performance.now();
		const env = {
			...inheritedEnvWithoutDeploymentSettings(),
			PUBLIC_CONVEX_URL: 'http://127.0.0.1:' + String(ports.cloud),
			PUBLIC_CLERK_PUBLISHABLE_KEY: credentials.PUBLIC_CLERK_PUBLISHABLE_KEY
		};
		async function run(name: string, command: string[], extra: NodeJS.ProcessEnv = {}) {
			const before = performance.now();
			const child = spawn(process.execPath, command, {
				cwd: dir,
				env: { ...env, ...extra },
				stdio: ['ignore', 'pipe', 'pipe']
			});
			redactInto(child.stdout, process.stdout);
			redactInto(child.stderr, process.stderr);
			const code = await exitCode(child);
			phase(name, before);
			if (code !== 0) throw new Error('Failed: ' + command.slice(0, 3).join(' '));
		}
		const playwright = ['x', 'playwright', 'test'];
		const reporter = '--reporter=./e2e/receipts.ts';
		const tasks = await Promise.allSettled([
			ready.finally(() => {
				phase('backend', setup);
			}),
			run('build', ['run', 'build']),
			testUserProblem(credentials).then((problem) => {
				phase('test-user', setup);
				if (problem) throw new Error(problem);
			}),
			...(shard
				? [
						run('browser-install', ['x', 'playwright', 'install', '--only-shell', 'chromium']),
						run('discovery', [...playwright, '--list', reporter])
					]
				: [])
		]);
		for (const task of tasks) if (task.status === 'rejected') throw task.reason;
		const testEnv = {
			...credentials,
			E2E_PREBUILT: '1',
			...(shard ? { E2E_TESTS_START: String(Date.now()) } : {}),
			E2E_OWN_PREVIEW: '1',
			E2E_PREVIEW_PORT: String(ports.preview)
		};
		if (!shard) return run('tests', [...playwright, ...args], testEnv);
		const all = JSON.parse(readFileSync(join(dir, 'discovered.json'), 'utf8')) as string[];
		const selected = partition(all, Number(shard));
		await run(
			'tests',
			[...playwright, reporter, '--grep', ' (?:' + selected.join('|') + ') '],
			testEnv
		);
		const passed = readPassed(selected, readFileSync(join(dir, 'passed.json'), 'utf8'));
		report = 'shard' + String(Number(shard)) + '=' + JSON.stringify({ all, passed }) + '\n';
		done = performance.now();
	});
	phase('cleanup', done);
	if (process.env.GITHUB_OUTPUT && report) appendFileSync(process.env.GITHUB_OUTPUT, report);
}

try {
	await main();
} catch (error) {
	console.error(`e2e-local: ${redact(error instanceof Error ? error.message : String(error))}`);
	process.exitCode = 1;
} finally {
	if (!process.env.CI) execFileSync(process.execPath, ['run', 'sync'], { stdio: 'inherit' });
}
