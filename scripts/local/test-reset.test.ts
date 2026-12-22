import { makeFunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, expect, test, vi } from 'vitest';
import { internal } from '../../convex/_generated/api';
import type { TableNames } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';

const origin = 'http://127.0.0.1:3430';
const clear = makeFunctionReference<'mutation', { origin: string }, number>('testReset:clear');
const reset = makeFunctionReference<
	'mutation',
	{ origin: string; seeds: string[] },
	{ deleted: number; seeded: boolean }
>('testReset:reset');
const modules = {
	...import.meta.glob('../../convex/**/*.ts'),
	'../../convex/testReset.ts': () => import('./test-reset')
};

afterEach(() => vi.unstubAllEnvs());

test('a disposable backend can load bank sync, empty every table and seed again', async () => {
	vi.stubEnv('BUDGE_TEST_ORIGIN', origin);
	vi.stubEnv('CONVEX_CLOUD_URL', origin);
	const t = convexTest(schema, modules);
	await t.mutation(internal.maintenance.seed.run, {});
	await t.mutation(internal.maintenance.seedBankSync.run, {});
	expect(await t.run((ctx) => ctx.db.query('bankConnections').first())).not.toBeNull();
	let cleared = 0;
	for (let batch = 0; batch < 10; batch++) {
		const count = await t.mutation(clear, { origin });
		if (count === 0) break;
		cleared += count;
	}
	expect(cleared).toBeGreaterThan(0);
	await t.run(async (ctx) => {
		for (const table of Object.keys(schema.tables) as TableNames[])
			expect(await ctx.db.query(table).first(), table).toBeNull();
	});
	await t.mutation(internal.maintenance.seed.run, {});
	expect(await t.run((ctx) => ctx.db.query('accounts').first())).not.toBeNull();
	const receipt = await t.mutation(reset, {
		origin,
		seeds: ['maintenance/seed:run', 'maintenance/seedBankSync:run']
	});
	expect(receipt.deleted).toBeGreaterThan(0);
	expect(receipt.seeded).toBe(true);
	expect(await t.run((ctx) => ctx.db.query('bankConnections').collect())).toHaveLength(4);
});

test.each([
	['cloud', 'https://invented.convex.cloud', origin, undefined],
	['owner', origin, undefined, undefined],
	['other checkout', origin, 'http://127.0.0.1:3431', undefined],
	['production', origin, origin, '1']
])('reset leaves %s data intact', async (_, url, marker, production) => {
	vi.stubEnv('BUDGE_TEST_ORIGIN', marker);
	vi.stubEnv('CONVEX_CLOUD_URL', url);
	vi.stubEnv('BUDGE_PRODUCTION', production);
	const t = convexTest(schema, modules);
	const id = await t.run((ctx) => ctx.db.insert('settings', { cutoverDate: '2024-01-01' }));
	await expect(t.mutation(clear, { origin })).rejects.toThrow('Refusing to clear');
	await expect(t.mutation(reset, { origin, seeds: ['maintenance/seed:run'] })).rejects.toThrow(
		'Refusing to clear'
	);
	expect(await t.run((ctx) => ctx.db.get('settings', id))).not.toBeNull();
});
