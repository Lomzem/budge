import * as Result from 'effect/Result';

import { sleep } from './processes';

function errorCode(error: unknown) {
	return error instanceof Error && 'code' in error ? error.code : undefined;
}

export function processGroupAlive(leader: number) {
	const probe = Result.try(() => process.kill(-leader, 0));
	if (Result.isSuccess(probe)) return true;
	const code = errorCode(probe.failure);
	if (code === 'ESRCH') return false;
	if (code === 'EPERM') return true;
	throw probe.failure;
}

async function interruptThenKill(leader: number) {
	process.kill(-leader, 'SIGINT');
	for (let waited = 0; waited < 150 && processGroupAlive(leader); waited++) await sleep(100);
	if (processGroupAlive(leader)) process.kill(-leader, 'SIGKILL');
	for (let waited = 0; waited < 50 && processGroupAlive(leader); waited++) await sleep(100);
}

export function stopProcessGroup(leader: number) {
	return interruptThenKill(leader).catch((error: unknown) => {
		if (errorCode(error) !== 'ESRCH') throw error;
	});
}
