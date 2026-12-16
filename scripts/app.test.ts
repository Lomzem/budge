import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, test, type TestContext } from 'vitest';

import { fakeCheckout, runApp } from './test-support';

type RegisterCleanup = TestContext['onTestFinished'];

function testCheckout(onTestFinished: RegisterCleanup, files: Record<string, string> = {}) {
	const checkout = fakeCheckout(files);
	onTestFinished(() => {
		rmSync(checkout, { recursive: true, force: true });
	});
	return checkout;
}

interface SeenRequest {
	path: string;
	authorization: string;
}

async function fakeBackend(onTestFinished: RegisterCleanup, { versionStatus = 200 } = {}) {
	const seen: SeenRequest[] = [];
	const server = createServer((request, response) => {
		seen.push({
			path: request.url ?? '',
			authorization: request.headers.authorization ?? ''
		});
		request.resume();
		response.statusCode = request.url === '/version' ? versionStatus : 500;
		response.end(request.url === '/version' ? '"invented"' : '{}');
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	onTestFinished(
		() =>
			new Promise<void>((resolve) => {
				server.close(() => {
					resolve();
				});
			})
	);
	const { port } = server.address() as AddressInfo;
	return { port, seen, beyondVersion: () => seen.filter((request) => request.path !== '/version') };
}

const ADMIN_KEY = 'anonymous-agent|invented-admin-key-0000';

function localConfig(port: number, overrides: Record<string, unknown> = {}) {
	return JSON.stringify({
		ports: { cloud: port, site: port + 1 },
		backendVersion: 'precompiled-2026-01-01-invented',
		adminKey: ADMIN_KEY,
		instanceSecret: 'invented-instance-secret',
		deploymentName: 'anonymous-agent',
		...overrides
	});
}

function anonymousEnvLocal(port: number) {
	return [
		'CONVEX_DEPLOYMENT=anonymous:anonymous-agent',
		`PUBLIC_CONVEX_URL=http://127.0.0.1:${String(port)}`
	].join('\n');
}

describe.concurrent('seed --list', () => {
	test('names every fixture an agent can load', async ({ onTestFinished }) => {
		const { code, stdout } = await runApp(['seed', '--list'], testCheckout(onTestFinished));

		expect(code).toBe(0);
		const names = stdout
			.trim()
			.split('\n')
			.map((line) => line.split(/\s+/)[0]);
		expect(names).toEqual(['empty-budget', 'budget-with-accounts', 'bank-sync']);
	});
});

const NON_LOCAL_DEPLOYMENTS = {
	'a cloud dev deployment': [
		'CONVEX_DEPLOYMENT=dev:invented-otter-123',
		'PUBLIC_CONVEX_URL=https://invented-otter-123.convex.cloud'
	].join('\n'),
	'a production deployment': [
		'CONVEX_DEPLOYMENT=prod:invented-otter-456',
		'PUBLIC_CONVEX_URL=https://invented-otter-456.convex.cloud'
	].join('\n'),
	"the owner's signed-in local deployment": [
		'CONVEX_DEPLOYMENT=local:local-invented-owner-budge',
		'PUBLIC_CONVEX_URL=http://127.0.0.1:3210'
	].join('\n'),
	'an anonymous name pointing at a cloud URL': [
		'CONVEX_DEPLOYMENT=anonymous:anonymous-agent',
		'PUBLIC_CONVEX_URL=https://invented-otter-123.convex.cloud'
	].join('\n'),
	'no deployment at all': ''
};

const INVENTED_DEPLOY_KEY = 'prod:invented-otter-456|bm90LWEtcmVhbC1rZXk=';

const CONFLICTING_SELECTORS = {
	'a deploy key in .env': { file: '.env', line: `CONVEX_DEPLOY_KEY=${INVENTED_DEPLOY_KEY}` },
	'a deploy key in .env.local': {
		file: '.env.local',
		line: `CONVEX_DEPLOY_KEY=${INVENTED_DEPLOY_KEY}`
	},
	'a self-hosted URL in .env': {
		file: '.env',
		line: 'CONVEX_SELF_HOSTED_URL=https://invented-otter-456.convex.cloud'
	},
	'a cloud deployment in .env': { file: '.env', line: 'CONVEX_DEPLOYMENT=dev:invented-otter-123' }
};

describe.concurrent.each([['reset'], ['seed', 'budget-with-accounts']])('%s', (...verb) => {
	test.for(Object.entries(NON_LOCAL_DEPLOYMENTS))(
		'refuses %s',
		async ([, envLocal], { onTestFinished }) => {
			const checkout = testCheckout(onTestFinished, {
				'.env.local': envLocal,
				'.convex/local/default/config.json': localConfig(3210)
			});

			const { code, stdout, stderr } = await runApp(verb, checkout);

			expect(code).toBe(1);
			expect(stderr).toMatch(/refus/i);
			expect(stdout).toBe('');
		}
	);

	test.for(Object.entries(CONFLICTING_SELECTORS))(
		'refuses %s, even beside a running local backend',
		async ([, { file, line }], { onTestFinished }) => {
			const backend = await fakeBackend(onTestFinished);
			const files: Record<string, string> = {
				'.env.local': anonymousEnvLocal(backend.port),
				'.convex/local/default/config.json': localConfig(backend.port)
			};
			files[file] = `${files[file] ?? ''}\n${line}\n`;

			const { code, stdout, stderr } = await runApp(verb, testCheckout(onTestFinished, files));

			expect(code).toBe(1);
			expect(stderr).toMatch(/refus/i);
			expect(stderr).toContain(line.split('=')[0]);
			expect(stdout).toBe('');
			expect(backend.beyondVersion()).toEqual([]);
		}
	);

	test('refuses a deploy key in the process environment', async ({ onTestFinished }) => {
		const backend = await fakeBackend(onTestFinished);
		const checkout = testCheckout(onTestFinished, {
			'.env.local': anonymousEnvLocal(backend.port),
			'.convex/local/default/config.json': localConfig(backend.port)
		});

		const { code, stderr } = await runApp(verb, checkout, {
			CONVEX_DEPLOY_KEY: INVENTED_DEPLOY_KEY
		});

		expect(code).toBe(1);
		expect(stderr).toMatch(/refus/i);
		expect(stderr).toContain('CONVEX_DEPLOY_KEY');
		expect(backend.beyondVersion()).toEqual([]);
	});

	test('refuses a local config that names a different deployment', async ({ onTestFinished }) => {
		const backend = await fakeBackend(onTestFinished);
		const checkout = testCheckout(onTestFinished, {
			'.env.local': anonymousEnvLocal(backend.port),
			'.convex/local/default/config.json': localConfig(backend.port, {
				deploymentName: 'anonymous-invented-other'
			})
		});

		const { code, stderr } = await runApp(verb, checkout);

		expect(code).toBe(1);
		expect(stderr).toMatch(/refus/i);
		expect(backend.beyondVersion()).toEqual([]);
	});

	test('refuses a local config that serves a different port', async ({ onTestFinished }) => {
		const backend = await fakeBackend(onTestFinished);
		const checkout = testCheckout(onTestFinished, {
			'.env.local': anonymousEnvLocal(backend.port),
			'.convex/local/default/config.json': localConfig(backend.port + 7)
		});

		const { code, stderr } = await runApp(verb, checkout);

		expect(code).toBe(1);
		expect(stderr).toMatch(/refus/i);
		expect(backend.beyondVersion()).toEqual([]);
	});
});

test.concurrent('reset refuses an anonymous deployment whose state is not in this checkout', async ({
	onTestFinished
}) => {
	const checkout = testCheckout(onTestFinished, { '.env.local': anonymousEnvLocal(3210) });

	const { code, stderr } = await runApp(['reset'], checkout);

	expect(code).toBe(1);
	expect(stderr).toMatch(/refus/i);
});

test.concurrent("reset talks only to the local config's backend, with its admin key", async ({
	onTestFinished
}) => {
	const backend = await fakeBackend(onTestFinished);
	const checkout = testCheckout(onTestFinished, {
		'.env.local': anonymousEnvLocal(backend.port),
		'.convex/local/default/config.json': localConfig(backend.port)
	});

	await runApp(['reset'], checkout, { CONVEX_DEPLOYMENT: 'dev:invented-otter-123' });

	expect(backend.beyondVersion().length).toBeGreaterThan(0);
	for (const request of backend.beyondVersion()) {
		expect(request.authorization).toContain(ADMIN_KEY);
	}
});

test.concurrent('reset treats a backend that answers with an error as not running', async ({
	onTestFinished
}) => {
	const backend = await fakeBackend(onTestFinished, { versionStatus: 500 });
	const checkout = testCheckout(onTestFinished, {
		'.env.local': anonymousEnvLocal(backend.port),
		'.convex/local/default/config.json': localConfig(backend.port)
	});

	const { code, stderr } = await runApp(['reset'], checkout);

	expect(code).toBe(1);
	expect(stderr).toMatch(/not running/);
	expect(backend.beyondVersion()).toEqual([]);
});
