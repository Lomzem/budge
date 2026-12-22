import { v } from 'convex/values';
import type { TableNames } from '../../convex/_generated/dataModel';
import { internalMutation, type MutationCtx } from '../../convex/_generated/server';
import schema from '../../convex/schema';
import { runSeed } from '../../convex/maintenance/seed';
import { runSeedBankSync } from '../../convex/maintenance/seedBankSync';
import { CLEAR_LIMIT } from './clear-limit';

function requireTestOrigin(origin: string) {
	if (
		process.env.BUDGE_PRODUCTION !== undefined ||
		(process.env.CONVEX_CLOUD_URL !== undefined &&
			!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/.test(process.env.CONVEX_CLOUD_URL)) ||
		!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
		process.env.BUDGE_TEST_ORIGIN !== origin
	)
		throw new Error('Refusing to clear a non-test backend.');
}

async function clearBatch(ctx: MutationCtx) {
	let deleted = 0;
	for (const table of Object.keys(schema.tables) as TableNames[]) {
		const rows = await ctx.db.query(table).take(CLEAR_LIMIT - deleted);
		for (const row of rows) await ctx.db.delete(table, row._id);
		deleted += rows.length;
		if (deleted === CLEAR_LIMIT) break;
	}
	return deleted;
}

export const clear = internalMutation({
	args: { origin: v.string() },
	returns: v.number(),
	handler: async (ctx, { origin }) => {
		requireTestOrigin(origin);
		return await clearBatch(ctx);
	}
});

const INLINE_SEEDS = new Map<string, (ctx: MutationCtx) => Promise<void>>([
	['maintenance/seed:run', runSeed],
	['maintenance/seedBankSync:run', runSeedBankSync]
]);

export const reset = internalMutation({
	args: { origin: v.string(), seeds: v.array(v.string()) },
	returns: v.object({ deleted: v.number(), seeded: v.boolean() }),
	handler: async (ctx, { origin, seeds }) => {
		requireTestOrigin(origin);
		const deleted = await clearBatch(ctx);
		if (deleted === CLEAR_LIMIT) return { deleted, seeded: false };
		const runners: ((ctx: MutationCtx) => Promise<void>)[] = [];
		for (const name of seeds) {
			const runner = INLINE_SEEDS.get(name);
			if (runner === undefined) return { deleted, seeded: false };
			runners.push(runner);
		}
		for (const runner of runners) await runner(ctx);
		return { deleted, seeded: true };
	}
});
