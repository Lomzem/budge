import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { findCheckout, requireInstalled } from '../scripts/local/checkout';
import { loadCredentials, testUserProblem } from '../scripts/local/credentials';
import { inheritedEnvWithoutDeploymentSettings, readEnvFile } from '../scripts/local/env-file';
import { exitCode } from '../scripts/local/processes';
import { redact, redactInto } from '../scripts/local/redaction';
import { withTestBackend } from '../scripts/local/test-backend';
import { partition } from './shards';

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
	await withTestBackend(checkout, 'e2e', credentials, async ({ dir, ports, ready }) => {
		const env = {
			...inheritedEnvWithoutDeploymentSettings(),
			PUBLIC_CONVEX_URL: 'http://127.0.0.1:' + String(ports.cloud),
			PUBLIC_CLERK_PUBLISHABLE_KEY: credentials.PUBLIC_CLERK_PUBLISHABLE_KEY
		};
		async function run(command: string[], extra: NodeJS.ProcessEnv = {}) {
			const child = spawn(process.execPath, command, {
				cwd: dir,
				env: { ...env, ...extra },
				stdio: ['ignore', 'pipe', 'pipe']
			});
			redactInto(child.stdout, process.stdout);
			redactInto(child.stderr, process.stderr);
			if ((await exitCode(child)) !== 0)
				throw new Error('Failed: ' + command.slice(0, 3).join(' '));
		}
		const playwright = ['x', 'playwright', 'test'];
		const reporter = '--reporter=./e2e/receipts.ts';
		const tasks = await Promise.allSettled([
			ready,
			run(['run', 'build']),
			testUserProblem(credentials).then((problem) => {
				if (problem) throw new Error(problem);
			}),
			...(shard
				? [
						run(['x', 'playwright', 'install', '--only-shell', 'chromium']),
						run([...playwright, '--list', reporter])
					]
				: [])
		]);
		for (const task of tasks) if (task.status === 'rejected') throw task.reason;
		const testEnv = {
			...credentials,
			E2E_PREBUILT: '1',
			E2E_OWN_PREVIEW: '1',
			E2E_PREVIEW_PORT: String(ports.preview)
		};
		if (!shard) return run([...playwright, ...args], testEnv);
		const all = JSON.parse(readFileSync(join(dir, 'discovered.json'), 'utf8')) as string[];
		const times = JSON.parse(process.env.E2E_TIMINGS ?? '{}') as Record<string, number>;
		const selected = partition(all, times, Number(shard));
		await run([...playwright, reporter, '--grep', ' (?:' + selected.join('|') + ') '], testEnv);
		const passed = JSON.parse(readFileSync(join(dir, 'passed.json'), 'utf8')) as [string, number][];
		if (JSON.stringify(passed.map(([name]) => name).sort()) !== JSON.stringify(selected.sort()))
			throw new Error('Incomplete journey results.');
		if (process.env.GITHUB_OUTPUT)
			appendFileSync(
				process.env.GITHUB_OUTPUT,
				'shard' + shard + '=' + JSON.stringify({ all, passed }) + '\n'
			);
	});
}

try {
	await main();
} catch (error) {
	console.error(`e2e-local: ${redact(error instanceof Error ? error.message : String(error))}`);
	process.exitCode = 1;
} finally {
	if (!process.env.CI) execFileSync(process.execPath, ['run', 'sync'], { stdio: 'inherit' });
}
