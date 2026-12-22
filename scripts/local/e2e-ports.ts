import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';

import { claimBackendPorts } from './backend';

const firstPort = 12000;
const blockSize = 4;

function firstOutboundPort() {
	if (process.platform !== 'linux') return 32768;
	const port = Number.parseInt(readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8'), 10);
	if (!Number.isInteger(port) || port > 65535) throw new Error('Invalid outbound port range.');
	return port;
}

function bind(port: number, host?: string) {
	const server = createServer((socket) => socket.destroy());
	return new Promise<Server | undefined>((resolve, reject) => {
		server.once('error', (error: NodeJS.ErrnoException) => {
			if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve(undefined);
			else reject(error);
		});
		server.listen(port, host, () => {
			resolve(server);
		});
	});
}

async function canBind(port: number) {
	for (const host of [undefined, '0.0.0.0']) {
		const server = await bind(port, host);
		if (!server) return false;
		server.close();
	}
	return true;
}

async function claimBlock(dir: string, base: number, taken: number[]) {
	const ports = { cloud: base + 1, site: base + 2, preview: base + 3 };
	const available = await Promise.all(Object.values(ports).map(canBind));
	if (available.includes(false)) return undefined;
	const backend = await claimBackendPorts(dir, ports.cloud, taken);
	return backend.cloud === ports.cloud && backend.site === ports.site ? ports : undefined;
}

export async function claimE2EPorts(dir: string, taken: number[] = []) {
	const blocks = Math.floor((firstOutboundPort() - firstPort) / blockSize);
	for (let offset = 0; offset < Math.min(100, blocks); offset++) {
		const base = firstPort + ((process.pid + offset) % blocks) * blockSize;
		if (taken.some((port) => port >= base && port < base + blockSize)) continue;
		const lock = await bind(base, '127.0.0.1');
		if (!lock) continue;
		const release = () => {
			lock.close();
		};
		const ports = await claimBlock(dir, base, taken).catch((error: unknown) => {
			release();
			throw error;
		});
		if (ports) return { ports, release };
		release();
	}
	throw new Error('No bindable test ports below the outbound port range.');
}
