import { v } from 'convex/values';
import type { TableNames } from '../../convex/_generated/dataModel';
import { internalMutation } from '../../convex/_generated/server';
import schema from '../../convex/schema';

export const clear = internalMutation({
	args: { origin: v.string() },
	returns: v.number(),
	handler: async (ctx, { origin }) => {
		if (
			process.env.BUDGE_PRODUCTION !== undefined ||
			(process.env.CONVEX_CLOUD_URL !== undefined &&
				!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/.test(process.env.CONVEX_CLOUD_URL)) ||
			!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
			process.env.BUDGE_TEST_ORIGIN !== origin
		)
			throw new Error('Refusing to clear a non-test backend.');
		const limit = 500;
		let deleted = 0;
		for (const table of Object.keys(schema.tables) as TableNames[]) {
			const rows = await ctx.db.query(table).take(limit - deleted);
			for (const row of rows) await ctx.db.delete(table, row._id);
			deleted += rows.length;
			if (deleted === limit) break;
		}
		return deleted;
	}
});
