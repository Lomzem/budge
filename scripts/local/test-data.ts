import { CLEAR_LIMIT } from './clear-limit';
import { requireLocalAnonymousDeployment } from './deployment';
import { sleep } from './processes';

export function setupWrite<T>(write: () => Promise<T>, retry = 0): Promise<T> {
	return write().catch(async (error: unknown) => {
		if (retry >= 3 || !(error instanceof Error) || !/\bTooManyWrites\b/.test(error.message))
			throw error;
		await sleep(1000 * (retry + 1));
		return setupWrite(write, retry + 1);
	});
}

function parseResetReceipt(value: unknown): { deleted: number; seeded: boolean } {
	if (value === null || typeof value !== 'object') throw new Error('Missing reset receipt.');
	const { deleted, seeded } = value as { deleted?: unknown; seeded?: unknown };
	if (
		typeof deleted !== 'number' ||
		!Number.isSafeInteger(deleted) ||
		deleted < 0 ||
		typeof seeded !== 'boolean'
	)
		throw new Error('Missing reset receipt.');
	return { deleted, seeded };
}

export async function resetTestData(dir: string, origin: string, seeds: readonly string[] = []) {
	const { url, adminKey } = requireLocalAnonymousDeployment(dir, 'reset test data');
	if (origin !== url || !/^http:\/\/127\.0\.0\.1:\d+$/.test(url) || !adminKey)
		throw new Error('Refusing to reset a different backend.');
	async function mutate(path: string, args: object) {
		return await setupWrite(async () => {
			const response = await fetch(url + '/api/mutation', {
				method: 'POST',
				redirect: 'error',
				signal: AbortSignal.timeout(30_000),
				headers: { Authorization: 'Convex ' + adminKey, 'Content-Type': 'application/json' },
				body: JSON.stringify({ path, format: 'convex_encoded_json', args: [args] })
			});
			const text = await response.text();
			const result = response.ok
				? (JSON.parse(text) as { status?: string; value?: unknown })
				: undefined;
			if (result?.status !== 'success')
				throw new Error(
					/\bTooManyWrites\b/.test(text) ? 'TooManyWrites' : 'Test mutation failed: ' + path
				);
			return result.value;
		});
	}
	let seeded = false;
	for (;;) {
		const receipt = parseResetReceipt(await mutate('testReset:reset', { origin, seeds }));
		if (receipt.deleted < CLEAR_LIMIT) {
			seeded = receipt.seeded;
			break;
		}
	}
	if (!seeded) {
		for (const seed of seeds) await mutate(seed, {});
	}
}
