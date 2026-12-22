import type { QueryCtx } from '../_generated/server';
import { publicError } from '../shared/errors';

export async function readCutoverDate(ctx: QueryCtx): Promise<string | null> {
	const settings = await ctx.db.query('settings').first();
	return settings?.cutoverDate ?? null;
}

export async function requireCutoverDate(ctx: QueryCtx): Promise<string> {
	const cutoverDate = await readCutoverDate(ctx);
	if (cutoverDate === null)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'required',
			field: 'cutoverDate',
			message: 'Set the cutover date first.'
		});
	return cutoverDate;
}
