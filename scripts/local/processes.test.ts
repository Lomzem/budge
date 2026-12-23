import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';

import { processGroupAlive, stopProcessGroup } from './process-groups';
import { freePort } from './processes';

test.each(['ESRCH', 'EPERM'])(
	'stopping a process group accepts only a vanished group on %s',
	async (code) => {
		using _kill = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
			if (signal === 0) return true;
			throw Object.assign(new Error(code), { code });
		});
		const stopped = stopProcessGroup(12345);
		if (code === 'ESRCH') await expect(stopped).resolves.toBeUndefined();
		else await expect(stopped).rejects.toMatchObject({ code });
	}
);

test('a process group that denies a liveness probe still exists', () => {
	using _kill = vi.spyOn(process, 'kill').mockImplementation(() => {
		throw Object.assign(new Error('permission denied'), { code: 'EPERM' });
	});
	expect(processGroupAlive(12345)).toBe(true);
});

const servers: Server[] = [];

afterEach(async () => {
	await Promise.all(
		servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve)))
	);
});

function occupy() {
	const server = createServer();
	servers.push(server);
	return new Promise<number>((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			resolve((server.address() as AddressInfo).port);
		});
	});
}

test('freePort skips a port another server holds, and ports already handed out', async () => {
	const held = await occupy();

	const port = await freePort(held, [held + 1]);

	expect(port).toBeGreaterThan(held + 1);
	expect(port).toBeLessThan(held + 100);
});

test('freePort wraps past 65535 to the first unprivileged port and respects taken ports', async () => {
	const port = await freePort(65535, [65535, 1024]);

	expect(port).toBeGreaterThan(1024);
	expect(port).toBeLessThan(1024 + 100);
});
