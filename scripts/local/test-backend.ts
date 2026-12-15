import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnAnonymousBackend, waitForAnonymousBackend } from './backend';
import { copyCheckout } from './checkout';
import type { Credentials } from './credentials';
import { claimE2EPorts } from './e2e-ports';
import { stopProcessGroup } from './processes';

export async function withTestBackend(
	checkout: string,
	purpose: 'capacity' | 'e2e',
	identity: Pick<Credentials, 'CLERK_JWT_ISSUER_DOMAIN' | 'E2E_CLERK_USER_ID'>,
	run: (context: {
		dir: string;
		ports: Awaited<ReturnType<typeof claimE2EPorts>>;
		ready: ReturnType<typeof waitForAnonymousBackend>;
	}) => Promise<void>
) {
	const dir = mkdtempSync(join(tmpdir(), 'budge-' + purpose + '-'));
	let pid: number | undefined;
	async function cleanUp() {
		if (pid !== undefined) await stopProcessGroup(pid);
		rmSync(dir, { recursive: true, force: true });
	}
	const interrupt = () => void cleanUp().finally(() => process.exit(1));
	process.once('SIGINT', interrupt);
	process.once('SIGTERM', interrupt);
	try {
		copyCheckout(checkout, dir);
		if (['.convex', '.env', '.env.local', '.local-app'].some((path) => existsSync(join(dir, path))))
			throw new Error('Expected a clean test checkout.');
		writeFileSync(
			join(dir, 'convex/testReset.ts'),
			"export { clear } from '../scripts/local/test-reset';\n",
			{ flag: 'wx' }
		);
		if (purpose === 'capacity')
			copyFileSync(join(dir, 'scripts/capacity/harness.js'), join(dir, 'convex/capacity.js'));
		const ports = await claimE2EPorts(dir);
		const logPath = join(dir, 'convex.log');
		const backend = spawnAnonymousBackend(dir, logPath, ports);
		pid = backend.pid;
		const ready = waitForAnonymousBackend(backend, dir, logPath, ports, identity, true);
		await run({ dir, ports, ready });
	} finally {
		process.off('SIGINT', interrupt);
		process.off('SIGTERM', interrupt);
		await cleanUp();
	}
}
