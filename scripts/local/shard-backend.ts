import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runConvex, setBackendEnvironment, type BackendPorts, type TestRuntime } from './backend';
import type { Credentials } from './credentials';
import { localConfigPath, requireLocalAnonymousDeployment } from './deployment';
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
		throw new Error('Backend key generation failed.');
	return adminKey;
}

const databaseFile = 'convex_local_backend.sqlite3';
const storageDir = 'convex_local_storage';

function copyBackendData(from: string, to: string) {
	const database = new DatabaseSync(join(from, databaseFile), { readOnly: true, timeout: 5000 });
	database.prepare('VACUUM INTO ?').run(join(to, databaseFile));
	database.close();
	cpSync(join(from, storageDir), join(to, storageDir), { recursive: true });
}

export async function startShardBackend(
	{ binary, backendVersion }: { binary: string; backendVersion: string },
	dir: string,
	{ cloud, site }: BackendPorts,
	identity: Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>,
	test: TestRuntime,
	data: string,
	installedData: string | undefined
) {
	test.ensureOpen();
	const env = { HOME: test.home, TMPDIR: test.home, PATH: process.env.PATH };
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
	const deployment = requireLocalAnonymousDeployment(dir, 'configure the backend');
	if (deployment.url !== url || deployment.adminKey !== adminKey)
		throw new Error('Backend configuration changed.');
	if (installedData) copyBackendData(installedData, data);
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
			join(data, storageDir),
			join(data, databaseFile)
		],
		{ cwd: dir, env, detached: true, stdio: 'ignore' }
	);
	test.track(backend);
	await once(backend, 'spawn');
	await waitFor(
		'the backend',
		30,
		async () => {
			test.ensureOpen();
			if (backend.exitCode !== null || backend.signalCode !== null)
				throw new Error('Backend exited early.');
			const response = await fetch(url + '/instance_name', {
				signal: AbortSignal.timeout(3000),
				redirect: 'error'
			}).catch(() => undefined);
			if (!response || response.status === 503) return false;
			if (!response.ok || (await response.text()) !== deploymentName)
				throw new Error('Unexpected backend identity.');
			return true;
		},
		100
	);
	if ((await setBackendEnvironment(deployment, dir, identity, test)) !== 0)
		throw new Error('Setting backend environment failed.');
	if (installedData) return deployment;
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
	if (code !== 0) throw new Error('Installing backend functions failed.');
	return deployment;
}
