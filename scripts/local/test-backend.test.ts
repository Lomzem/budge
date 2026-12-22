import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { expect, test, type TestContext } from 'vitest';
import { fakeCheckout } from '../test-support';
import { buildMarker } from './build-marker';
import { processGroupAlive } from './process-groups';

type RegisterCleanup = TestContext['onTestFinished'];

function runScript(cwd: string, script: string, env: NodeJS.ProcessEnv) {
	const child = spawn('bun', ['--no-env-file', script], { cwd, env });
	let stderr = '';
	child.stderr.on('data', (chunk: Buffer) => {
		stderr += chunk.toString();
	});
	return new Promise<{ status: number | null; stderr: string }>((resolve) => {
		child.once('close', (status) => {
			resolve({ status, stderr });
		});
	});
}

const setupSteps = ['build', 'install'] as const;
const cases = Array.from({ length: 32 }, (_, i) => 'feature/case-' + String(i));

test.concurrent('four isolated workers pass and publish shard 8 exactly once', async ({
	onTestFinished
}) => {
	await checkRun(onTestFinished, 'success', '', 4);
});

test.concurrent('a transient backend download failure retries once and passes', async ({
	onTestFinished
}) => {
	await checkRun(onTestFinished, 'transient', '', 4);
});

test.concurrent('a three-journey shard stops after the primary without testing or publishing', async ({
	onTestFinished
}) => {
	await checkRun(onTestFinished, 'undersized', '', 1);
});

test.concurrent.for(setupSteps)(
	'an early %s failure stops the primary without booting another backend, testing or publishing',
	async (step, { onTestFinished }) => {
		await checkRun(onTestFinished, step, 'exit 7', 1);
	}
);

test.concurrent.for(setupSteps)(
	'if %s fails during worker startup, all four backends stop without testing or publishing',
	async (step, { onTestFinished }) => {
		await checkRun(onTestFinished, step, 'bun fail.js', 4);
	}
);

test.concurrent('a late build failure and a wrong identity on the second backend to start prevent writes to that backend', async ({
	onTestFinished
}) => {
	await checkRun(onTestFinished, 'build', 'bun fail.js', 4, 2);
});

test.concurrent.for([2, 3, 4] as const)(
	'a wrong identity on backend %i fails the shard even when the others pass',
	async (worker, { onTestFinished }) => {
		await checkRun(onTestFinished, 'identity', '', 4, worker);
	}
);

test.concurrent.for([
	'digest',
	'cachedDigest',
	'missing',
	'redirect',
	'clientError',
	'directory',
	'symlink'
] as const)(
	'an invalid backend release (%s) stops the shard before any executable or tests run',
	async (step, { onTestFinished }) => {
		await checkRun(onTestFinished, step, '', 0);
	}
);

test.concurrent('a different instance on the primary port receives no environment or functions', async ({
	onTestFinished
}) => {
	await checkRun(onTestFinished, 'primary', '', 1, 1);
});

async function runCapacity(onTestFinished: RegisterCleanup, extra: NodeJS.ProcessEnv = {}) {
	const { cwd, tmp, cached } = fixture(onTestFinished, 'success', '', 0);
	mkdirSync(join(cwd, 'scripts/capacity'), { recursive: true });
	writeFileSync(join(cwd, 'scripts/capacity/harness.js'), 'export const capacity = true;\n');
	writeFileSync(
		join(cwd, 'capacity-run.js'),
		`
				import { existsSync } from 'node:fs';
				import { join } from 'node:path';
				import { withTestBackend } from './scripts/local/test-backend.ts';
				await withTestBackend(
					process.cwd(),
					'capacity',
					{
						CLERK_JWT_ISSUER_DOMAIN: 'https://example.invalid',
						E2E_CLERK_USER_ID: 'user_capacity'
					},
					async ({ dir, ready }, startSecondary) => {
						if (startSecondary !== undefined) throw new Error('Unexpected secondary starter');
						if (!existsSync(join(dir, 'convex/capacity.js')))
							throw new Error('Missing capacity harness');
						await ready;
					}
				);
			`
	);
	const result = await runScript(cwd, 'capacity-run.js', {
		PATH: process.env.PATH,
		HOME: cwd,
		RUNNER_ENVIRONMENT: 'github-hosted',
		E2E_CONVEX_ARCHIVE: cached,
		TMPDIR: tmp,
		STARTS: join(tmp, 'starts'),
		REQUESTS: join(cwd, 'requests'),
		...extra
	});
	return { cwd, tmp, result };
}

test.concurrent('capacity on hosted Linux uses the verified shard binary and tmpfs', async ({
	onTestFinished
}) => {
	const { cwd, tmp, result } = await runCapacity(onTestFinished);
	expect(result.status, result.stderr).toBe(0);
	const starts = readStarts(tmp, 'github-hosted');
	expect(starts).toHaveLength(1);
	const [worker] = starts;
	expect(worker?.pid).toMatch(/^\d+$/);
	expect(processGroupAlive(Number(worker?.pid))).toBe(false);
	const requests = readFileSync(join(cwd, 'requests'), 'utf8').trim().split('\n').filter(Boolean);
	expect(requests).toContain(String(worker?.dir) + ' identity');
	expect(requests).toContain(String(worker?.dir) + ' environment');
	expect(requests).toContain(String(worker?.dir) + ' functions');
});

test.concurrent('a discarded runner stops the backend and leaves its files', async ({
	onTestFinished
}) => {
	const { tmp, result } = await runCapacity(onTestFinished, { GITHUB_ACTIONS: 'true' });
	const starts = readFileSync(join(tmp, 'starts'), 'utf8').trim().split('\n');
	const [pid, , dir = '', , , , , data = ''] = starts[0]?.split('\t') ?? [];
	onTestFinished(() => {
		if (dirname(data) === '/dev/shm') rmSync(data, { recursive: true, force: true });
	});
	const discarded = process.platform === 'linux';
	expect(result.status, result.stderr).toBe(0);
	expect(starts).toHaveLength(1);
	expect(processGroupAlive(Number(pid))).toBe(false);
	expect([dir, data].map((path) => existsSync(path))).toEqual([discarded, discarded]);
});

test.concurrent('a command that closes its input early still reports its own exit code', async ({
	onTestFinished
}) => {
	const cwd = fakeCheckout({
		'close-input.js': `
			import { closeSync } from 'node:fs';
			closeSync(0);
			await Bun.sleep(200);
			process.exit(3);
		`,
		'run.js': `
			import { runLocalCommand } from ${JSON.stringify(resolve('scripts/local/backend.ts'))};
			const code = await runLocalCommand(
				process.cwd(),
				['--no-env-file', 'close-input.js'],
				process.env,
				undefined,
				'x'.repeat(1024 * 1024)
			);
			process.exit(code === 3 ? 0 : 1);
		`
	});
	onTestFinished(() => {
		rmSync(cwd, { recursive: true, force: true });
	});
	const result = await runScript(cwd, 'run.js', { PATH: process.env.PATH, HOME: cwd });
	expect(result).toEqual({ status: 0, stderr: '' });
});

const errors = {
	undersized: 'Invalid worker count',
	build: 'Failed: run build',
	install: 'Failed: x playwright install',
	identity: 'Unexpected backend identity.',
	primary: 'Unexpected backend identity.',
	digest: 'Backend archive failed integrity check',
	cachedDigest: 'Backend archive failed integrity check',
	directory: 'Invalid backend archive',
	symlink: 'Invalid backend archive',
	missing: 'Missing backend executable',
	redirect: 'Unexpected backend download redirect',
	clientError: 'Backend download failed.'
};
type Scenario = keyof typeof errors | 'success' | 'transient';
function fixture(
	onTestFinished: RegisterCleanup,
	step: Scenario,
	failure: string,
	wrongWorker: number
) {
	const passes = step === 'success' || step === 'transient';
	const discovered = step === 'undersized' ? cases.slice(0, 24) : cases;
	const build = step === 'build' ? failure : 'mkdir .svelte-kit';
	const install = step === 'install' ? failure : 'exit 0';
	const runTests = step === 'identity' || passes;
	const cwd = fakeCheckout({
		'.gitignore': 'node_modules/\ntmp/\nrequests\n',
		'package.json': JSON.stringify({ scripts: { build } }),
		'fail.js': `
			import { readFileSync } from 'node:fs';
			const deadline = Date.now() + 5000;
			while (readFileSync(process.env.STARTS, 'utf8').trim().split('\\n').length < 4 && Date.now() < deadline)
				await Bun.sleep(20);
			process.exit(7);
		`,
		'convex/auth.config.ts': '',
		'node_modules/.bin/playwright': `#!/bin/sh
			if [ "$1" = install ]; then ${install}; exit $?; fi
			while [ ! -e "$E2E_BUILD_DIR/${buildMarker}" ]; do sleep 0.02; done
			${runTests ? 'exec bun version.js "$@"' : 'touch "$STARTS.tests"'}
		`,
		'e2e/journeys.ts': `export const journeys = ${JSON.stringify(discovered.map((name) => ({ name })))};\n`,
		'version.js': `
			import { appendFileSync } from 'node:fs';
			appendFileSync(process.env.REQUESTS, process.cwd() + ' tests\\n');
			const grep = new RegExp(process.argv[process.argv.indexOf('--grep') + 1]);
			const passed = [];
			for (const name of ${JSON.stringify(cases)}) {
				if (!grep.test(' ' + name + ' ')) continue;
				const start = performance.now();
				const response = await fetch(process.env.PUBLIC_CONVEX_URL + '/version');
				if (!response.ok || await response.text() !== process.cwd()) process.exit(1);
				passed.push([name, Math.ceil(performance.now() - start)]);
			}
			await Bun.write('passed.json', JSON.stringify(passed));
			appendFileSync(process.env.REQUESTS, process.cwd() + ' passed\\n');
		`,
		'node_modules/convex/package.json': '{}',
		'node_modules/convex/bin/main.js': `
			import { appendFileSync } from 'node:fs';
			if (process.argv[2] === 'dev') process.exit(1);
			if (process.argv[2] === 'env') {
				const variables = new Map((await Bun.stdin.text()).split('\\n').map((line) => line.split('=')));
				const origin = new URL(variables.get('BUDGE_TEST_ORIGIN'));
				if (
					process.argv[3] !== 'set' ||
					variables.size !== 3 ||
					origin.hostname !== '127.0.0.1' ||
					variables.get('CLERK_JWT_ISSUER_DOMAIN') !== 'https://example.invalid' ||
					!['user_test', 'user_capacity'].includes(variables.get('BUDGE_OWNER_SUBJECT'))
				)
					process.exit(1);
				appendFileSync(process.env.REQUESTS, process.cwd() + ' environment\\n');
			}
			if (process.argv.includes('--push')) {
				const target = await Bun.file(process.argv[process.argv.indexOf('--env-file') + 1]).text();
				const url = target.match(/^CONVEX_SELF_HOSTED_URL=(.+)$/m)[1];
				const response = await fetch(url + '/push', { method: 'POST' });
				if (!response.ok) process.exit(1);
			}
		`,
		'convex-local-backend': `#!/usr/bin/env bun
			import { Database } from 'bun:sqlite';
			import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
			import { createServer } from 'node:http';
			import { dirname, join } from 'node:path';
			const tmp = dirname(process.cwd());
			const starts = join(tmp, 'starts');
			const requests = join(tmp, '..', 'requests');
			appendFileSync(requests, process.cwd() + ' executed\\n');
			function flag(name) {
				const index = process.argv.indexOf(name);
				if (index < 0 || !process.argv[index + 1]) process.exit(1);
				return process.argv[index + 1];
			}
			const instance = flag('--instance-name');
			const secret = flag('--instance-secret');
			if (process.argv[2] === 'keygen' && process.argv[3] === 'admin-key') {
				console.log(instance + '|invented');
				process.exit(0);
			}
			if (flag('--interface') !== '127.0.0.1') process.exit(1);
			const cloud = Number(flag('--port'));
			const data = dirname(process.argv.at(-1));
			const storage = dirname(flag('--local-storage'));
			const mode = statSync(data).mode & 0o777;
			appendFileSync(starts, [process.pid, cloud, process.cwd(), process.env.HOME, instance, Bun.hash(secret), process.argv[1], data, storage, mode].join('\\t') + '\\n');
			const workers = readFileSync(starts, 'utf8').trim().split('\\n');
			const position = workers.findIndex(line => line.split('\\t')[0] === String(process.pid)) + 1;
			const wrong = position === ${String(wrongWorker)};
			mkdirSync(flag('--local-storage'), { recursive: true });
			const database = new Database(process.argv.at(-1));
			database.run('create table if not exists functions (name text)');
			function reportFunctions() {
				if (database.query('select name from functions').get())
					appendFileSync(requests, process.cwd() + ' functions\\n');
			}
			let starting = true;
			createServer((request, response) => {
				if (request.url === '/push' && request.method === 'POST') {
					database.run("insert into functions values ('testReset:clear')");
					reportFunctions();
					return response.end();
				}
				if (request.url === '/version') {
					appendFileSync(requests, process.cwd() + ' version\\n');
					return response.end(process.cwd());
				}
				if (request.url !== '/instance_name') {
					response.statusCode = 404;
					return response.end();
				}
				if (starting) {
					starting = false;
					response.statusCode = 503;
					return response.end();
				}
				appendFileSync(requests, process.cwd() + ' identity\\n');
				if (!wrong) reportFunctions();
				response.end(wrong ? 'anonymous-other' : instance);
			}).listen(cloud, '127.0.0.1');
			setTimeout(() => process.exit(1), 10000);
		`,
		'tmp/starts': '',
		requests: '',
		'run.js': `
			import { readFileSync } from 'node:fs';
			const realFetch = globalThis.fetch;
			let attempts = 0;
			globalThis.fetch = async (url, options) => {
				if (new URL(url).origin === 'https://api.clerk.com')
					return Response.json({ email_addresses: [{ email_address: 'test@example.invalid' }] });
				if (new URL(url).origin === 'https://github.com') {
					const limit = process.env.FAILURE === 'transient' ? 2 : 1;
					if (attempts >= limit || options.redirect !== 'manual') throw new Error('Unexpected download');
					attempts++;
					if (process.env.FAILURE === 'transient' && attempts === 1)
						return new Response('', { status: 503 });
					const host = process.env.FAILURE === 'redirect' ? 'example.invalid' : 'release-assets.githubusercontent.com';
					return Response.redirect('https://' + host + '/archive');
				}
				if (new URL(url).origin === 'https://release-assets.githubusercontent.com') {
					if (options.redirect !== 'error') throw new Error('Unsafe redirect');
					if (process.env.FAILURE === 'clientError') return new Response('', { status: 404 });
					const archive = readFileSync('tmp/fixture.zip');
					return new Response(archive, {headers: {'content-length': String(archive.length)}});
				}
				if (new URL(url).hostname !== '127.0.0.1') throw new Error('Unexpected host');
				return realFetch(url, options);
			};
			await import('./e2e/run-local.ts');
		`
	});
	onTestFinished(() => {
		rmSync(cwd, { recursive: true, force: true });
	});
	chmodSync(join(cwd, 'node_modules/.bin/playwright'), 0o700);
	for (const path of ['scripts/local', 'e2e/run-local.ts', 'e2e/shards.ts', 'e2e/median-ms.json'])
		cpSync(path, join(cwd, path), { recursive: true });
	for (const name of ['effect', 'playwright-core'])
		symlinkSync(resolve('node_modules', name), join(cwd, 'node_modules', name), 'dir');
	const tmp = join(cwd, 'tmp');
	const git = (...args: string[]) =>
		execFileSync('git', args, { cwd, env: { PATH: process.env.PATH, HOME: cwd } });
	git('add', step === 'missing' ? 'package.json' : 'convex-local-backend');
	const archive = git('archive', '--format=zip', git('write-tree').toString().trim());
	const path = join(tmp, 'fixture.zip');
	writeFileSync(path, archive);
	const link = join(cwd, 'node_modules/fixture.zip');
	if (step === 'symlink') symlinkSync(path, link);
	const cached: Partial<Record<Scenario, string>> = {
		directory: tmp,
		symlink: link,
		cachedDigest: path,
		identity: path,
		success: path
	};
	const sha256 = createHash('sha256')
		.update(step === 'digest' || step === 'cachedDigest' ? 'different' : archive)
		.digest('hex');
	writeFileSync(
		join(cwd, 'scripts/local/convex-release.json'),
		JSON.stringify({
			version: 'precompiled-2026-09-15-4e9b83a',
			assets: {
				[process.platform + '-' + process.arch]: { name: 'test.zip', size: archive.length, sha256 }
			}
		})
	);
	const runner = runTests ? 'github-hosted' : 'self-hosted';
	return { cwd, tmp, cached: cached[step], runner, runTests };
}

function readStarts(tmp: string, runner: string) {
	return readFileSync(join(tmp, 'starts'), 'utf8')
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((line) => {
			const [pid, cloud, dir, home, instance, secretHash, binary, data, storage, mode] =
				line.split('\t');
			if (!dir || !data) throw new Error('Missing worker paths.');
			expect(storage).toBe(data);
			if (process.platform === 'linux' && runner === 'github-hosted') {
				expect(dirname(data)).toBe('/dev/shm');
				expect(Number(mode)).toBe(0o700);
			} else expect(data).toBe(join(dir, '.convex/local/default'));
			expect(existsSync(data)).toBe(false);
			return { pid, cloud, dir, home, instance, secretHash, binary, data };
		});
}

function checkReport(output: string) {
	expect(output).toMatch(/^shard8=[^\n]+\n$/);
	const report = JSON.parse(output.slice('shard8='.length)) as {
		all: string[];
		passed: [string, number][];
	};
	expect(report.all).toEqual(cases);
	expect(report.passed.map(([name]) => name).sort()).toEqual([
		'feature/case-15',
		'feature/case-23',
		'feature/case-31',
		'feature/case-7'
	]);
	for (const row of report.passed) {
		expect(row).toHaveLength(2);
		expect(Number.isSafeInteger(row[1])).toBe(true);
		expect(row[1]).toBeGreaterThan(0);
	}
}

function expectedError(step: Scenario) {
	return step === 'success' || step === 'transient' ? undefined : errors[step];
}

async function checkRun(
	onTestFinished: RegisterCleanup,
	step: Scenario,
	failure: string,
	expectedStarts: number,
	wrongWorker = 0
) {
	const { cwd, tmp, cached, runner, runTests } = fixture(
		onTestFinished,
		step,
		failure,
		wrongWorker
	);
	const result = await runScript(cwd, 'run.js', {
		PATH: process.env.PATH,
		HOME: cwd,
		CI: '1',
		E2E_SHARD: '8',
		RUNNER_ENVIRONMENT: runner,
		E2E_CONVEX_ARCHIVE: cached,
		TMPDIR: tmp,
		STARTS: join(tmp, 'starts'),
		REQUESTS: join(cwd, 'requests'),
		FAILURE: step,
		GITHUB_OUTPUT: join(tmp, 'results'),
		PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_' + Buffer.from('example.invalid$').toString('base64'),
		CLERK_SECRET_KEY: 'sk_test_invented',
		CLERK_JWT_ISSUER_DOMAIN: 'https://example.invalid',
		E2E_CLERK_USER_ID: 'user_test',
		E2E_CLERK_USER_EMAIL: 'test@example.invalid'
	});
	const error = expectedError(step);
	if (error === undefined) {
		expect(result.status, result.stderr).toBe(0);
		checkReport(readFileSync(join(tmp, 'results'), 'utf8'));
	} else {
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(error);
	}
	const starts = readStarts(tmp, runner);
	expect(starts).toHaveLength(expectedStarts);
	expect(new Set(starts.map((start) => start.data)).size).toBe(expectedStarts);
	for (const { pid, cloud, dir, home } of starts) {
		expect(pid).toMatch(/^\d+$/);
		expect(processGroupAlive(Number(pid))).toBe(false);
		expect(cloud).toMatch(/^\d+$/);
		expect(dir).toBeTruthy();
		expect(home).toBeTruthy();
	}
	for (const field of ['pid', 'cloud', 'dir', 'home', 'instance', 'secretHash'] as const)
		expect(new Set(starts.map((start) => start[field])).size).toBe(expectedStarts);
	expect(readdirSync(tmp).toSorted()).toEqual(
		error === undefined ? ['fixture.zip', 'results', 'starts'] : ['fixture.zip', 'starts']
	);
	const requests = readFileSync(join(cwd, 'requests'), 'utf8').trim().split('\n').filter(Boolean);
	if (!expectedStarts) expect(requests).toEqual([]);
	else expect(new Set(starts.map((start) => start.binary)).size).toBe(1);
	if (step === 'primary') {
		expect(requests).toContain(String(starts[0]?.dir) + ' identity');
		expect(requests.some((line) => / (environment|functions)$/.test(line))).toBe(false);
	}
	const tested: string[] = [];
	for (const [index, { dir }] of starts.entries()) {
		const verified = index + 1 !== wrongWorker;
		if (runTests && verified) tested.push(dir);
		expect(requests).toContain(dir + ' identity');
		for (const action of ['environment', 'functions'])
			expect(requests.includes(dir + ' ' + action), action).toBe(verified);
	}
	for (const action of ['tests', 'version', 'passed']) {
		const suffix = ' ' + action;
		expect(requests.filter((line) => line.endsWith(suffix)).sort()).toEqual(
			tested.map((dir) => dir + suffix).sort()
		);
	}
}
