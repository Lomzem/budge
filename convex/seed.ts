import { v } from 'convex/values';

import { internalMutation } from './_generated/server';
import { runSeed } from './maintenance/seed';

export const run = internalMutation({
	args: {},
	returns: v.null(),
	handler: async (ctx) => {
		await runSeed(ctx);
		return null;
	}
});
