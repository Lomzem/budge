import type { ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runLocalCommand, spawnAnonymousBackend, waitForAnonymousBackend } from './backend';
import { copyCheckout } from './checkout';
import { withCleanup } from './cleanup';
import type { Credentials } from './credentials';
import { localConfigPath, requireNoDeploymentOverrides } from './deployment';
import { claimE2EPorts } from './e2e-ports';
import { processGroupAlive, stopProcessGroup } from './process-groups';
import { startShardBackend } from './shard-backend';
import { installShardBinary } from './shard-binary';

type Identity = Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>;
type PortClaim = Awaited<ReturnType<typeof claimE2EPorts>>;
interface TestBackend {
	dir: string;
	ports: PortClaim['ports'];
	ready: ReturnType<typeof waitForAnonymousBackend>;
	execute: (command: string[], env: NodeJS.ProcessEnv) => Promise<number>;
}

function isHostedLinux() {
	return process.platform === 'linux' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
}

function runnerDiscardsFiles() {
	return process.env.GITHUB_ACTIONS === 'true' && isHostedLinux();
}

function usesShardBackend(purpose: 'capacity' | 'e2e' | 'shard', hostedLinux: boolean) {
	return purpose === 'shard' || (purpose === 'capacity' && hostedLinux);
}

export async function withTestBackend(
	checkout: string,
	purpose: 'capacity' | 'e2e' | 'shard',
	identity: Identity,
	run: (
		first: TestBackend,
		startSpare?: (after: Promise<unknown>) => Promise<TestBackend>
	) => Promise<void>
) {
	const hostedLinux = isHostedLinux();
	const dirs: string[] = [];
	let release: ReturnType<typeof installShardBinary> | undefined;
	let firstData: string | undefined;
	const claims: PortClaim[] = [];
	const pids = new Set<number>();
	let closing: Promise<void> | undefined;
	function ensureOpen() {
		if (closing) throw new Error('Test backend startup interrupted.');
	}
	function track(child: ChildProcess) {
		const { pid } = child;
		if (pid === undefined) return;
		pids.add(pid);
		child.once('close', () => {
			if (!processGroupAlive(pid)) pids.delete(pid);
		});
	}
	function cleanUp() {
		closing ??= Promise.all([...pids].map(stopProcessGroup)).then(() => {
			for (const claim of claims) claim.release();
			if (runnerDiscardsFiles()) return;
			for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
		});
		return closing;
	}
	const interrupt = () => void cleanUp().finally(() => process.exit(1));
	process.on('SIGINT', interrupt);
	process.on('SIGTERM', interrupt);
	await withCleanup(
		async () => {
			async function start(first?: TestBackend, after?: Promise<unknown>): Promise<TestBackend> {
				ensureOpen();
				const dir = mkdtempSync(join(tmpdir(), 'budge-' + purpose + '-'));
				dirs.push(dir);
				copyCheckout(checkout, dir, purpose === 'shard');
				if (
					['.convex', '.env', '.env.local', '.local-app'].some((path) =>
						existsSync(join(dir, path))
					)
				)
					throw new Error('Expected a clean test checkout.');
				writeFileSync(
					join(dir, 'convex/testReset.ts'),
					"export { clear, reset } from '../scripts/local/test-reset';\n",
					{ flag: 'wx' }
				);
				if (purpose === 'capacity')
					copyFileSync(join(dir, 'scripts/capacity/harness.js'), join(dir, 'convex/capacity.js'));
				const home = usesShardBackend(purpose, hostedLinux) ? join(dir, '.local-app') : undefined;
				const claim = await claimE2EPorts(dir, first ? Object.values(first.ports) : []);
				claims.push(claim);
				const { ports } = claim;
				ensureOpen();
				const runtime = { home, ensureOpen, track };
				let ready: TestBackend['ready'];
				if (home) {
					requireNoDeploymentOverrides(dir, 'start the shard backend');
					mkdirSync(home, { mode: 0o700 });
					const tmpfsData = hostedLinux
						? mkdtempSync('/dev/shm/budge-' + purpose + '-')
						: undefined;
					if (tmpfsData) dirs.push(tmpfsData);
					const data = tmpfsData ?? dirname(localConfigPath(dir));
					const installedData = firstData;
					firstData ??= data;
					if (!release) {
						const tools = mkdtempSync(join(tmpdir(), 'budge-convex-'));
						dirs.push(tools);
						release = installShardBinary(tools, runtime);
					}
					ready = Promise.all([release, first?.ready, after]).then(([installed]) =>
						startShardBackend(installed, dir, ports, identity, runtime, data, installedData)
					);
				} else {
					const logPath = join(dir, 'convex.log');
					const backend = spawnAnonymousBackend(dir, logPath, ports);
					track(backend);
					ready = waitForAnonymousBackend(backend, dir, logPath, ports, identity, runtime);
				}
				ready.catch(() => undefined);
				function execute(command: string[], env: NodeJS.ProcessEnv) {
					return runLocalCommand(dir, command, env, runtime);
				}
				return { dir, ports, ready, execute };
			}
			const first = await start();
			await run(first, purpose === 'shard' ? (after) => start(first, after) : undefined);
		},
		() =>
			withCleanup(cleanUp, () => {
				process.off('SIGINT', interrupt);
				process.off('SIGTERM', interrupt);
			})
	);
}
