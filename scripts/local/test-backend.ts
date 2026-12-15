import { copyFileSync, cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnAnonymousBackend, waitForAnonymousBackend } from './backend';
import { copyCheckout } from './checkout';
import type { Credentials } from './credentials';
import { claimE2EPorts } from './e2e-ports';
import { stopProcessGroup } from './processes';

type Identity = Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>;
interface TestBackend {
	dir: string;
	ports: Awaited<ReturnType<typeof claimE2EPorts>>;
	ready: ReturnType<typeof waitForAnonymousBackend>;
}

export async function withTestBackend(
	checkout: string,
	purpose: 'capacity' | 'e2e' | 'shard',
	identity: Identity,
	run: (first: TestBackend, ...others: TestBackend[]) => Promise<void>
) {
	const dirs: string[] = [];
	const pids: number[] = [];
	let closing = false;
	async function cleanUp() {
		closing = true;
		await Promise.all(pids.map(stopProcessGroup));
		for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
	}
	const interrupt = () => void cleanUp().finally(() => process.exit(1));
	process.once('SIGINT', interrupt);
	process.once('SIGTERM', interrupt);
	try {
		async function prepare() {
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
			return { dir, ports: await claimE2EPorts(dir) };
		}
		async function start({ dir, ports }: Awaited<ReturnType<typeof prepare>>, first?: TestBackend) {
			const home = purpose === 'shard' ? join(dir, '.local-app') : undefined;
			if (first && home) {
				await first.ready;
				const cache = join(first.dir, '.local-app', '.cache', 'convex');
				if (existsSync(cache)) cpSync(cache, join(home, '.cache', 'convex'), { recursive: true });
			}
			if (closing) throw new Error('Test backend startup interrupted.');
			const logPath = join(dir, 'convex.log');
			const backend = spawnAnonymousBackend(dir, logPath, ports, home);
			if (backend.pid !== undefined) pids.push(backend.pid);
			return waitForAnonymousBackend(backend, dir, logPath, ports, identity, true, home);
		}
		const primary = await prepare();
		const secondary = purpose === 'shard' ? await prepare() : undefined;
		const assigned = [...Object.values(primary.ports), ...Object.values(secondary?.ports ?? {})];
		if (new Set(assigned).size !== assigned.length) throw new Error('Duplicate worker port.');
		const first = { ...primary, ready: start(primary) };
		if (secondary) await run(first, { ...secondary, ready: start(secondary, first) });
		else await run(first);
	} finally {
		process.off('SIGINT', interrupt);
		process.off('SIGTERM', interrupt);
		await cleanUp();
	}
}
