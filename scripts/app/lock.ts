import { spawn, spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';

import { withCleanup } from '../local/cleanup';
import { stateDir } from './state';

async function acquire(fd: number) {
	const { status, error } = spawnSync('flock', ['--exclusive', '--nonblock', '3'], {
		stdio: ['ignore', 'ignore', 'inherit', fd]
	});
	if (status === 0) return;
	if (status !== 1) {
		throw new Error('app lifecycle locking requires the util-linux flock command.', {
			cause: error
		});
	}
	console.log('app: waiting for another lifecycle command in this checkout…');
	await new Promise<void>((resolve, reject) => {
		const child = spawn('flock', ['--exclusive', '3'], {
			stdio: ['ignore', 'ignore', 'inherit', fd]
		});
		child.once('error', reject);
		child.once('exit', (code) => {
			if (code === 0) resolve();
			else reject(new Error('could not acquire the app lifecycle lock'));
		});
	});
}

export function withLifecycleLock<T>(checkout: string, operation: () => Promise<T>) {
	const fd = openSync(join(stateDir(checkout), 'lifecycle.lock'), 'a', 0o600);
	return withCleanup(
		async () => {
			await acquire(fd);
			return operation();
		},
		() => {
			closeSync(fd);
		}
	);
}
