import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { claimE2EPorts } from './e2e-ports';
import { portInUse } from './processes';

function portDirectory() {
	const dir = mkdtempSync(join(tmpdir(), 'budge-ports-'));
	onTestFinished(() => {
		rmSync(dir, { recursive: true, force: true });
	});
	return dir;
}

test.each(['locked', 'excluded'])('workers avoid unbound ports that are %s', async (state) => {
	const dir = portDirectory();
	const first = await claimE2EPorts(dir);
	const primary = Object.values(first.ports);
	if (state === 'locked') onTestFinished(first.release);
	else first.release();
	const second = await claimE2EPorts(dir, state === 'excluded' ? primary : []);
	onTestFinished(second.release);
	expect(new Set([...primary, ...Object.values(second.ports)]).size).toBe(6);
});

test('workers skip a port that cannot bind even when both loopback probes fail', async () => {
	const dir = portDirectory();
	const initial = await claimE2EPorts(dir);
	const port = initial.ports.site;
	initial.release();
	const held = createServer();
	await new Promise<void>((resolve, reject) => {
		held.once('error', reject);
		held.listen(port, '127.0.0.2', resolve);
	});
	onTestFinished(() => {
		held.close();
	});
	expect(await portInUse(port)).toBe(false);
	const next = await claimE2EPorts(dir);
	onTestFinished(next.release);
	expect(Object.values(next.ports)).not.toContain(port);
});

function launch() {
	const cwd = mkdtempSync(join(tmpdir(), 'budge-ports-'));
	const child = spawn(
		'bun',
		['--no-env-file', new URL('e2e-ports.fixture.ts', import.meta.url).pathname],
		{ cwd }
	);
	const exited = new Promise((resolve) => child.once('close', resolve));
	const ready = new Promise<number[]>((resolve, reject) => {
		child.once('error', reject);
		child.once('exit', (code) => {
			reject(new Error(`binding subprocess exited ${String(code)}`));
		});
		child.stdout.once('data', (chunk: Buffer) => {
			resolve(Object.values(JSON.parse(chunk.toString()) as Record<string, number>));
		});
	});
	return { cwd, child, exited, ready };
}

test('concurrent E2E runs bind distinct frontend and backend ports and release only their own', async () => {
	const first = launch();
	const second = launch();
	try {
		const [a, b] = await Promise.all([first.ready, second.ready]);
		expect(new Set([...a, ...b]).size).toBe(6);
		const firstOutbound =
			process.platform === 'linux'
				? Number.parseInt(readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8'), 10)
				: 49152;
		for (const port of [...a, ...b]) expect(port).toBeLessThan(firstOutbound);
		expect(await Promise.all([...a, ...b].map(portInUse))).toEqual(Array(6).fill(true));
		first.child.stdin.end('stop');
		expect(await first.exited).toBe(0);
		expect(await Promise.all(a.map(portInUse))).toEqual([false, false, false]);
		expect(await Promise.all(b.map(portInUse))).toEqual([true, true, true]);
		second.child.stdin.end('stop');
		expect(await second.exited).toBe(0);
		expect(await Promise.all(b.map(portInUse))).toEqual([false, false, false]);
	} finally {
		for (const run of [first, second]) {
			if (run.child.exitCode === null) run.child.kill('SIGKILL');
			await run.exited;
			rmSync(run.cwd, { recursive: true, force: true });
		}
	}
});
