import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { headlessShellInstalled } from '../scripts/local/browser';
import { buildMarker } from '../scripts/local/build-marker';
import { findCheckout, requireInstalled } from '../scripts/local/checkout';
import { withCleanup } from '../scripts/local/cleanup';
import { loadCredentials, testUserProblem } from '../scripts/local/credentials';
import { inheritedEnvWithoutDeploymentSettings, readEnvFile } from '../scripts/local/env-file';
import { portInUse } from '../scripts/local/processes';
import { redact } from '../scripts/local/redaction';
import { withTestBackend } from '../scripts/local/test-backend';
import { partition, readPassed, workerGroups } from './shards';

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
	await withTestBackend(checkout, purpose, credentials, async (first, startSecondary) => {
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
		async function run(
			name: string,
			command: string[],
			extra: NodeJS.ProcessEnv = {},
			worker = first
		) {
			const before = performance.now();
			const code = await worker.execute(command, { ...env, ...extra });
			phase(name, before);
			if (code !== 0) throw new Error('Failed: ' + command.slice(0, 3).join(' '));
		}
		const playwright = ['x', 'playwright', 'test'];
		const reporter = '--reporter=./e2e/receipts.ts';
		function ready(worker: typeof first, name: string, since: number) {
			return withCleanup(
				async () => {
					const { url } = await worker.ready;
					return { ...worker, url };
				},
				() => {
					phase(name, since);
				}
			);
		}
		const primary = ready(first, 'primary-backend', setup);
		let setupFailed = false;
		function failSetup(error: unknown): never {
			setupFailed = true;
			throw error;
		}
		const build = run('build', ['run', 'build'], { BUDGE_PREVIEW_ONLY: '1' })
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
		const workers = ['primary', ...(startSecondary ? ['secondary', 'tertiary', 'quaternary'] : [])];
		async function discover() {
			const since = performance.now();
			const { journeys } = await import('./journeys');
			phase('discovery', since);
			return journeys.map((journey) => journey.name);
		}
		async function prepare() {
			const [all] = await finish([
				shard ? discover() : undefined,
				testUserProblem(credentials).then((problem) => {
					phase('test-user', setup);
					if (problem) throw new Error(problem);
				}),
				primary
			]);
			if (!all) return;
			const selected = partition(all, Number(shard));
			return { all, selected, groups: workerGroups(selected, workers.length) };
		}
		const prepared = prepare();
		const shared = finish([build, install, prepared]).then(([, , journeys]) => {
			phase('shared-setup', setup);
			return journeys;
		});
		async function startWorker(name: string) {
			if (!startSecondary || name === 'primary') return primary;
			await prepared;
			if (setupFailed) await shared;
			const since = performance.now();
			return ready(await startSecondary(), name + '-backend', since);
		}
		const startups = workers.map(startWorker);
		const testing = finish(
			workers.map(async (name, index) => {
				const [worker, journeys] = await finish([startups[index] ?? primary, prepared, install]);
				if (setupFailed) await shared;
				const testEnv = {
					...credentials,
					PUBLIC_CONVEX_URL: worker.url,
					E2E_PREBUILT: '1',
					E2E_BUILD_DIR: dir,
					...(shard ? { E2E_TESTS_START: String(Date.now()) } : {}),
					E2E_OWN_PREVIEW: '1',
					E2E_PREVIEW_PORT: String(worker.ports.preview)
				};
				if (await portInUse(worker.ports.preview))
					throw new Error(
						`Preview port ${testEnv.E2E_PREVIEW_PORT} is in use before Playwright launch.`
					);
				if (!journeys) {
					const grep = grepArg(args);
					await run('tests', [...playwright, ...args], {
						...testEnv,
						...(grep ? { E2E_GREP: grep } : {})
					});
					return [];
				}
				const assigned = journeys.groups[index];
				if (!assigned) throw new Error('Missing worker assignment.');
				const grep = ' (?:' + assigned.join('|') + ') ';
				await run(
					name + '-tests',
					[...playwright, reporter, '--grep', grep],
					{ ...testEnv, E2E_GREP: grep },
					worker
				);
				return readPassed(assigned, readFileSync(join(worker.dir, 'passed.json'), 'utf8'));
			})
		);
		testing.catch(() => undefined);
		const [journeys] = await finish([shared, Promise.allSettled(startups)]);
		const results = await testing;
		if (!journeys) return;
		const { all, selected } = journeys;
		const passed = readPassed(selected, JSON.stringify(results.flat()));
		report = 'shard' + String(Number(shard)) + '=' + JSON.stringify({ all, passed }) + '\n';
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
