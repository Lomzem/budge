import { requireLocalAnonymousDeployment } from './deployment';
import { sleep } from './processes';

export async function setupWrite<T>(write: () => Promise<T>): Promise<T> {
	for (let retry = 0; ; retry++) {
		try {
			return await write();
		} catch (error) {
			if (retry >= 3 || !(error instanceof Error) || !/\bTooManyWrites\b/.test(error.message))
				throw error;
			await sleep(1000 * (retry + 1));
		}
	}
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
	for (;;) {
		const rows = await mutate('testReset:clear', { origin });
		if (rows === 0) break;
		if (typeof rows !== 'number' || !Number.isSafeInteger(rows) || rows < 1)
			throw new Error('Missing reset receipt.');
	}
	for (const seed of seeds) await mutate(seed, {});
}
