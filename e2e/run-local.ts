import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { headlessShellInstalled } from '../scripts/local/browser';
import { buildMarker, workersMarker } from '../scripts/local/build-marker';
import { findCheckout, requireInstalled } from '../scripts/local/checkout';
import { withCleanup } from '../scripts/local/cleanup';
import { loadCredentials, testUserProblem } from '../scripts/local/credentials';
import { inheritedEnvWithoutDeploymentSettings, readEnvFile } from '../scripts/local/env-file';
import { portInUse } from '../scripts/local/processes';
import { redact } from '../scripts/local/redaction';
import { withTestBackend } from '../scripts/local/test-backend';
import type { WorkerBackend } from './backends';
import { partition, readPassed } from './shards';

function grepArg(cliArgs: readonly string[]) {
	for (let i = 0; i < cliArgs.length; i++) {
		const arg = cliArgs[i];
		if (arg === '-g' || arg === '--grep') return cliArgs[i + 1];
		if (arg?.startsWith('--grep=')) return arg.slice('--grep='.length);
	}
	return undefined;
}

async function finish<T extends unknown[]>(
	tasks: [...T]
): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
	await Promise.allSettled(tasks);
	return Promise.all(tasks);
}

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
	const purpose = shard ? 'shard' : 'e2e';
	await withTestBackend(checkout, purpose, credentials, async (first, startSpare) => {
		const { dir, ports } = first;
		phase('checkout', start);
		const setup = performance.now();
		const browsersPath =
			process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), '.cache', 'ms-playwright');
		const env = {
			...inheritedEnvWithoutDeploymentSettings(),
			...(shard ? { PLAYWRIGHT_BROWSERS_PATH: browsersPath } : {}),
			PUBLIC_CONVEX_URL: shard ? '' : 'http://127.0.0.1:' + String(ports.cloud),
			PUBLIC_CLERK_PUBLISHABLE_KEY: credentials.PUBLIC_CLERK_PUBLISHABLE_KEY
		};
		async function run(name: string, command: string[], extra: NodeJS.ProcessEnv = {}) {
			const before = performance.now();
			const code = await first.execute(command, { ...env, ...extra });
			phase(name, before);
			if (code !== 0) throw new Error('Failed: ' + command.slice(0, 3).join(' '));
		}
		let setupFailed = false;
		function failSetup(error: unknown): never {
			setupFailed = true;
			throw error;
		}
		const build = run('build', ['--bun', 'run', 'build'], { BUDGE_PREVIEW_ONLY: '1' })
			.then(() => {
				writeFileSync(join(dir, buildMarker), '');
			})
			.catch(failSetup);
		const install =
			shard && !headlessShellInstalled(browsersPath)
				? run('browser-install', ['x', 'playwright', 'install', '--only-shell', 'chromium']).catch(
						failSetup
					)
				: undefined;
		async function discover() {
			const since = performance.now();
			const { journeys } = await import('./journeys');
			phase('discovery', since);
			return journeys.map((journey) => journey.name);
		}
		const inventory = finish([
			shard ? discover() : undefined,
			testUserProblem(credentials).then((problem) => {
				phase('test-user', setup);
				if (problem) throw new Error(problem);
			})
		]).then(([all]) => all && { all, selected: partition(all, Number(shard)) });
		const shared = finish([build, install, inventory]).then(([, , journeys]) => {
			phase('shared-setup', setup);
			return journeys;
		});
		async function bootSpares() {
			await finish([first.ready, inventory]);
			if (setupFailed) await shared;
		}
		const booting = startSpare ? bootSpares() : undefined;
		booting?.catch(() => undefined);
		const workers = finish([
			first,
			...(startSpare && booting ? [startSpare(booting), startSpare(booting)] : [])
		]);
		function ready(worker: typeof first, name: string) {
			return withCleanup(
				() => worker.ready,
				() => {
					phase(name + '-backend', setup);
				}
			);
		}
		async function startWorkers() {
			const started = await workers;
			const names = ['primary', 'secondary', 'tertiary'];
			await finish([
				install,
				...started.map((worker, index) => ready(worker, names[index] ?? String(index)))
			]);
			if (setupFailed) await shared;
			writeFileSync(join(dir, workersMarker), '');
		}
		const startups = startWorkers();
		async function test() {
			const [started, journeys] = await finish([workers, inventory]);
			if (setupFailed) await shared;
			const previews = started.map((worker) => worker.ports.preview);
			const inUse = await Promise.all(previews.map(portInUse));
			if (inUse.includes(true))
				throw new Error(
					`Preview port ${String(previews[inUse.indexOf(true)])} is in use before Playwright launch.`
				);
			const backends: WorkerBackend[] = started.map((worker) => ({
				dir: worker.dir,
				convexUrl: 'http://127.0.0.1:' + String(worker.ports.cloud),
				baseURL: 'http://127.0.0.1:' + String(worker.ports.preview)
			}));
			const grep = journeys ? ' (?:' + journeys.selected.join('|') + ') ' : grepArg(args);
			const filters = journeys && grep ? ['--reporter=./e2e/receipts.ts', '--grep', grep] : args;
			await run(
				'tests',
				['x', 'playwright', 'test', '--workers=' + String(backends.length), ...filters],
				{
					...credentials,
					E2E_PREBUILT: '1',
					E2E_BUILD_DIR: dir,
					E2E_WORKER_BACKENDS: JSON.stringify(backends),
					...(shard ? { E2E_TESTS_START: String(Date.now()) } : {}),
					...(grep ? { E2E_GREP: grep } : {})
				}
			);
			return journeys
				? readPassed(journeys.selected, readFileSync(join(dir, 'passed.json'), 'utf8'))
				: [];
		}
		const testing = test();
		testing.catch(() => undefined);
		const [journeys] = await finish([shared, startups]);
		const passed = await testing;
		if (!journeys) return;
		report =
			'shard' + String(Number(shard)) + '=' + JSON.stringify({ all: journeys.all, passed }) + '\n';
		done = performance.now();
	});
	phase('cleanup', done);
	if (process.env.GITHUB_OUTPUT && report) appendFileSync(process.env.GITHUB_OUTPUT, report);
}

await main()
	.catch((error: unknown) => {
		console.error(`e2e-local: ${redact(error instanceof Error ? error.message : String(error))}`);
		process.exitCode = 1;
	})
	.finally(() => {
		if (!process.env.CI) execFileSync(process.execPath, ['run', 'sync'], { stdio: 'inherit' });
	});
