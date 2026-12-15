import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
	anonymousConvexEnv,
	runConvex,
	setBackendEnvironment,
	type BackendPorts,
	type TestRuntime
} from './backend';
import type { Credentials } from './credentials';
import {
	localConfigPath,
	requireLocalAnonymousDeployment,
	requireNoDeploymentOverrides
} from './deployment';
import { exitCode, waitFor } from './processes';

async function generateAdminKey(
	binary: string,
	instance: string[],
	dir: string,
	env: NodeJS.ProcessEnv,
	test: TestRuntime
) {
	const key = spawn(binary, ['keygen', 'admin-key', ...instance], {
		cwd: dir,
		env,
		detached: true,
		stdio: ['ignore', 'pipe', 'ignore'],
		timeout: 10000
	});
	test.track(key);
	const result = exitCode(key);
	let output = '';
	key.stdout.on('data', (chunk: Buffer) => {
		output += chunk.toString();
	});
	await once(key, 'spawn');
	const code = await result;
	const adminKey = output.trim();
	if (code !== 0 || !adminKey || /[\r\n]/.test(adminKey))
		throw new Error('Secondary backend key generation failed.');
	return adminKey;
}

export async function startSecondaryBackend(
	primary: string,
	dir: string,
	{ cloud, site }: BackendPorts,
	identity: Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>,
	test: TestRuntime
) {
	requireNoDeploymentOverrides(dir, 'start the secondary backend');
	const { backendVersion } = JSON.parse(readFileSync(localConfigPath(primary), 'utf8')) as {
		backendVersion?: unknown;
	};
	if (
		typeof backendVersion !== 'string' ||
		!/^precompiled-\d{4}-\d{2}-\d{2}-[\w.-]+$/.test(backendVersion)
	)
		throw new Error('Missing or invalid primary backend version.');
	const binary = join(
		primary,
		'.local-app',
		'.cache',
		'convex',
		'binaries',
		backendVersion,
		'convex-local-backend'
	);
	const home = join(dir, '.local-app');
	mkdirSync(home, { mode: 0o700 });
	const env = { ...anonymousConvexEnv(), HOME: home, TMPDIR: home };
	const deploymentName = 'anonymous-' + randomBytes(12).toString('hex');
	const instanceSecret = randomBytes(32).toString('hex');
	const instance = ['--instance-name', deploymentName, '--instance-secret', instanceSecret];
	const adminKey = await generateAdminKey(binary, instance, dir, env, test);
	test.ensureOpen();
	const config = localConfigPath(dir);
	const state = dirname(config);
	mkdirSync(state, { recursive: true, mode: 0o700 });
	writeFileSync(
		config,
		JSON.stringify({
			backendVersion,
			deploymentName,
			instanceSecret,
			adminKey,
			ports: { cloud, site }
		}),
		{ flag: 'wx', mode: 0o600 }
	);
	const url = 'http://127.0.0.1:' + String(cloud);
	writeFileSync(
		join(dir, '.env.local'),
		'CONVEX_DEPLOYMENT=anonymous:' + deploymentName + '\nPUBLIC_CONVEX_URL=' + url + '\n',
		{ flag: 'wx', mode: 0o600 }
	);
	const deployment = requireLocalAnonymousDeployment(dir, 'configure the secondary backend');
	if (deployment.url !== url || deployment.adminKey !== adminKey)
		throw new Error('Secondary backend configuration changed.');
	const backend = spawn(
		binary,
		[
			...instance,
			'--disable-beacon',
			'--interface',
			'127.0.0.1',
			'--port',
			String(cloud),
			'--site-proxy-port',
			String(site),
			'--local-storage',
			join(state, 'convex_local_storage'),
			join(state, 'convex_local_backend.sqlite3')
		],
		{ cwd: dir, env, detached: true, stdio: 'ignore' }
	);
	test.track(backend);
	await once(backend, 'spawn');
	await waitFor(
		'the secondary backend',
		30,
		async () => {
			test.ensureOpen();
			if (backend.exitCode !== null || backend.signalCode !== null)
				throw new Error('Secondary backend exited early.');
			const response = await fetch(url + '/instance_name', {
				signal: AbortSignal.timeout(3000),
				redirect: 'error'
			}).catch(() => undefined);
			if (!response || response.status === 503) return false;
			if (!response.ok || (await response.text()) !== deploymentName)
				throw new Error('Unexpected secondary backend identity.');
			return true;
		},
		100
	);
	if ((await setBackendEnvironment(deployment, dir, identity, test)) !== 0)
		throw new Error('Setting secondary backend environment failed.');
	const code = await runConvex(
		deployment,
		dir,
		[
			'run',
			'--push',
			'--typecheck',
			'disable',
			'--codegen',
			'disable',
			'testReset:clear',
			JSON.stringify({ origin: url })
		],
		undefined,
		test
	);
	if (code !== 0) throw new Error('Installing secondary backend functions failed.');
	return deployment;
}
