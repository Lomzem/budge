import type { ChildProcess } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runLocalCommand, spawnAnonymousBackend, waitForAnonymousBackend } from './backend';
import { copyCheckout } from './checkout';
import type { Credentials } from './credentials';
import { claimE2EPorts } from './e2e-ports';
import { processGroupAlive, stopProcessGroup } from './processes';

type Identity = Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>;
type PortClaim = Awaited<ReturnType<typeof claimE2EPorts>>;
interface TestBackend {
	dir: string;
	ports: PortClaim['ports'];
	ready: ReturnType<typeof waitForAnonymousBackend>;
	execute: (command: string[], env: NodeJS.ProcessEnv) => Promise<number>;
}

export async function withTestBackend(
	checkout: string,
	purpose: 'capacity' | 'e2e' | 'shard',
	identity: Identity,
	run: (first: TestBackend, startSecondary?: () => Promise<TestBackend>) => Promise<void>
) {
	const dirs: string[] = [];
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
			for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
		});
		return closing;
	}
	const interrupt = () => void cleanUp().finally(() => process.exit(1));
	process.on('SIGINT', interrupt);
	process.on('SIGTERM', interrupt);
	try {
		async function start(first?: TestBackend): Promise<TestBackend> {
			ensureOpen();
			const dir = mkdtempSync(join(tmpdir(), 'budge-' + purpose + '-'));
			dirs.push(dir);
			copyCheckout(checkout, dir, purpose === 'shard');
			if (
				['.convex', '.env', '.env.local', '.local-app'].some((path) => existsSync(join(dir, path)))
			)
				throw new Error('Expected a clean test checkout.');
			writeFileSync(
				join(dir, 'convex/testReset.ts'),
				"export { clear } from '../scripts/local/test-reset';\n",
				{ flag: 'wx' }
			);
			if (purpose === 'capacity')
				copyFileSync(join(dir, 'scripts/capacity/harness.js'), join(dir, 'convex/capacity.js'));
			const home = purpose === 'shard' ? join(dir, '.local-app') : undefined;
			if (first && home) {
				cpSync(join(first.dir, '.svelte-kit'), join(dir, '.svelte-kit'), { recursive: true });
				const cache = join(first.dir, '.local-app', '.cache', 'convex');
				if (existsSync(cache)) cpSync(cache, join(home, '.cache', 'convex'), { recursive: true });
			}
			const claim = await claimE2EPorts(dir, first ? Object.values(first.ports) : []);
			claims.push(claim);
			const { ports } = claim;
			ensureOpen();
			const logPath = join(dir, 'convex.log');
			const backend = spawnAnonymousBackend(dir, logPath, ports, home);
			track(backend);
			const runtime = { home, ensureOpen, track };
			const ready = waitForAnonymousBackend(backend, dir, logPath, ports, identity, runtime);
			function execute(command: string[], env: NodeJS.ProcessEnv) {
				return runLocalCommand(dir, command, env, runtime);
			}
			return { dir, ports, ready, execute };
		}
		const first = await start();
		await run(first, purpose === 'shard' ? () => start(first) : undefined);
	} finally {
		try {
			await cleanUp();
		} finally {
			process.off('SIGINT', interrupt);
			process.off('SIGTERM', interrupt);
		}
	}
}
