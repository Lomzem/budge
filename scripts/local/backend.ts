import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Writable } from 'node:stream';

import { withCleanup } from './cleanup';
import type { Credentials } from './credentials';
import {
	checkLocalAnonymousDeployment,
	localConfigPath,
	readLocalConfig,
	requireNoDeploymentOverrides,
	type LocalDeployment
} from './deployment';
import { inheritedEnvWithoutDeploymentSettings } from './env-file';
import { spawnLogged } from './logged';
import { exitCode, freePort, reachable, waitFor } from './processes';
import { redact, redactInto } from './redaction';

export interface BackendPorts {
	cloud: number;
	site: number;
}

export const convexCli = join(
	dirname(createRequire(import.meta.url).resolve('convex/package.json')),
	'bin',
	'main.js'
);

function anonymousConvexEnv(): NodeJS.ProcessEnv {
	return { ...inheritedEnvWithoutDeploymentSettings(), CONVEX_AGENT_MODE: 'anonymous' };
}

export interface TestRuntime {
	home: string | undefined;
	ensureOpen: () => void;
	track: (child: ChildProcess) => void;
}

function captureInputFailure(input: Writable) {
	let failure: Error | undefined;
	input.on('error', (error: NodeJS.ErrnoException) => {
		if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') failure ??= error;
	});
	return () => failure;
}

export async function runLocalCommand(
	dir: string,
	command: string[],
	env: NodeJS.ProcessEnv,
	test?: TestRuntime,
	stdin?: string
) {
	test?.ensureOpen();
	const home = test?.home;
	const child = spawn(process.execPath, command, {
		cwd: dir,
		env: home ? { ...env, HOME: home, TMPDIR: home } : env,
		detached: test !== undefined,
		stdio: ['pipe', 'pipe', 'pipe']
	});
	test?.track(child);
	redactInto(child.stdout, process.stdout);
	redactInto(child.stderr, process.stderr);
	const inputFailure = captureInputFailure(child.stdin);
	child.stdin.end(stdin);
	const code = await exitCode(child);
	const failure = inputFailure();
	if (failure === undefined) return code;
	process.stderr.write(`Command input failed: ${redact(failure.message)}\n`);
	return code || 1;
}

export function runConvex(
	deployment: LocalDeployment,
	dir: string,
	args: string[],
	test?: TestRuntime
) {
	const binding = mkdtempSync(join(test ? join(dir, '.local-app') : tmpdir(), 'budge-convex-'));
	const envFile = join(binding, 'deployment.env');
	writeFileSync(
		envFile,
		`CONVEX_SELF_HOSTED_URL=${deployment.url}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${deployment.adminKey}\n`,
		{ mode: 0o600 }
	);
	return withCleanup(
		() =>
			runLocalCommand(
				dir,
				[...noAutomaticEnvFile(), convexCli, ...args, '--env-file', envFile],
				inheritedEnvWithoutDeploymentSettings(),
				test
			),
		() => {
			rmSync(binding, { recursive: true, force: true });
		}
	);
}

function noAutomaticEnvFile() {
	return process.versions.bun === undefined ? [] : ['--no-env-file'];
}

function backendStillRunning(dir: string) {
	const pattern = join(dirname(localConfigPath(dir)), 'convex_local_backend');
	return spawnSync('pgrep', ['-f', '--', pattern], { stdio: 'ignore' }).status === 0;
}

function moveLocalConfig(dir: string, ports: BackendPorts) {
	const path = localConfigPath(dir);
	if (!existsSync(path)) return;
	const config = JSON.parse(readFileSync(path, 'utf8')) as { ports?: BackendPorts };
	if (config.ports?.cloud === ports.cloud && config.ports.site === ports.site) return;
	writeFileSync(path, `${JSON.stringify({ ...config, ports }, null, 2)}\n`);
}

export async function claimBackendPorts(
	dir: string,
	preferred?: number,
	taken: number[] = []
): Promise<BackendPorts> {
	if (backendStillRunning(dir)) {
		throw new Error(
			"a backend for this checkout's .convex/local is still running outside `bun run app up`; stop it first."
		);
	}
	const cloud = await freePort(preferred ?? readLocalConfig(dir)?.cloudPort ?? 3210, taken);
	const site = await freePort(cloud + 1, [...taken, cloud]);
	moveLocalConfig(dir, { cloud, site });
	return { cloud, site };
}

function anonymousSelection(dir: string) {
	const path = join(dir, '.local-app', 'convex-dev.env');
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	writeFileSync(path, 'CONVEX_DEPLOYMENT=anonymous:anonymous-agent\n');
	return path;
}

export function spawnAnonymousBackend(dir: string, logPath: string, ports: BackendPorts) {
	requireNoDeploymentOverrides(dir, 'start the local backend');
	return spawnLogged({
		cwd: dir,
		logPath,
		env: anonymousConvexEnv(),
		secretConfig: localConfigPath(dir),
		command: [
			process.execPath,
			'--no-env-file',
			convexCli,
			'dev',
			'--typecheck',
			'disable',
			'--codegen',
			'disable',
			'--env-file',
			anonymousSelection(dir),
			'--local-cloud-port',
			String(ports.cloud),
			'--local-site-port',
			String(ports.site)
		]
	});
}

function servedDeployment(dir: string, ports: BackendPorts) {
	const check = checkLocalAnonymousDeployment(dir);
	if (!check.local) return undefined;
	return check.deployment.url === `http://127.0.0.1:${String(ports.cloud)}`
		? check.deployment
		: undefined;
}

function repushAfterEnvVarsChange(dir: string) {
	const now = new Date();
	utimesSync(join(dir, 'convex', 'auth.config.ts'), now, now);
}

function startupFailure(logPath: string) {
	if (!existsSync(logPath)) return '';
	const log = readFileSync(logPath, 'utf8');
	if (/Requested port \d+ is not available|EADDRINUSE|Address already in use/i.test(log))
		return ', port unavailable';
	if (log.includes('Failed to run backend binary')) return ', backend binary failed';
	if (log.includes('Failed to fetch latest backend version')) return ', version lookup failed';
	if (log.includes('Local backend did not start on port')) return ', startup timeout';
	return '';
}

export async function waitForAnonymousBackend(
	backend: ChildProcess,
	dir: string,
	logPath: string,
	ports: BackendPorts,
	credentials: Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>,
	test?: TestRuntime
) {
	const stillRunning = () => {
		if (backend.exitCode === null && backend.signalCode === null) return;
		const status = backend.signalCode
			? 'signal ' + backend.signalCode
			: 'exit ' + String(backend.exitCode);
		throw new Error('`convex dev` exited early (' + status + startupFailure(logPath) + ')');
	};

	let deployment: LocalDeployment | undefined;
	await waitFor(
		'the anonymous backend',
		180,
		async () => {
			stillRunning();
			deployment = servedDeployment(dir, ports);
			return deployment !== undefined && (await reachable(`${deployment.url}/version`));
		},
		250
	);
	if (deployment === undefined) throw new Error('the anonymous backend did not start');
	stillRunning();

	await setBackendEnvironment(deployment, credentials, test !== undefined).finally(stillRunning);
	repushAfterEnvVarsChange(dir);
	await waitFor(
		'Convex functions',
		120,
		() => {
			stillRunning();
			return readFileSync(logPath, 'utf8').includes('Convex functions ready');
		},
		250
	);
	return deployment;
}

export async function setBackendEnvironment(
	{ url, adminKey }: Pick<LocalDeployment, 'url' | 'adminKey'>,
	credentials: Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>,
	allowTestReset: boolean
) {
	const changes = [
		...(allowTestReset ? [{ name: 'BUDGE_TEST_ORIGIN', value: url }] : []),
		{ name: 'CLERK_JWT_ISSUER_DOMAIN', value: credentials.CLERK_JWT_ISSUER_DOMAIN },
		{ name: 'BUDGE_OWNER_SUBJECT', value: credentials.E2E_CLERK_USER_ID }
	];
	const response = await fetch(url + '/api/update_environment_variables', {
		method: 'POST',
		redirect: 'error',
		signal: AbortSignal.timeout(30_000),
		headers: { Authorization: 'Convex ' + adminKey, 'Content-Type': 'application/json' },
		body: JSON.stringify({ changes })
	});
	if (!response.ok)
		throw new Error(`Setting the backend environment failed: HTTP ${String(response.status)}.`);
}
