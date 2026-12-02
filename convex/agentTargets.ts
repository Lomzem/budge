import { v, type Infer } from 'convex/values';

import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { normalCategory } from './agentCategories';
import { publicError } from './lib/publicError';
import { parseTargetChanges } from './lib/targetChanges';
import { targetValidator } from './lib/targets';

const setTargets = v.object({
	targets: v.array(
		v.object({ categoryId: v.id('categories'), target: v.union(targetValidator, v.null()) })
	)
});

export type SetTargets = Infer<typeof setTargets>;

async function requireVisible(ctx: MutationCtx, category: Doc<'categories'>, where: string) {
	if (category.hidden === true) {
		throw publicError('INVALID_INPUT', `${where} names a hidden Category.`);
	}
	const group = await ctx.db.get('categoryGroups', category.groupId);
	if (group?.hidden === true) {
		throw publicError('INVALID_INPUT', `${where} names a Category in a hidden Group.`);
	}
}

export const set = internalMutation({
	args: { body: v.string() },
	returns: setTargets,
	handler: async (ctx, { body }): Promise<SetTargets> => {
		const changes = parseTargetChanges(body);
		if ('refused' in changes) throw publicError('INVALID_INPUT', changes.refused);
		const targets: SetTargets['targets'] = [];
		for (const [index, { categoryId, target }] of changes.entries()) {
			const where = `targets[${String(index)}].categoryId`;
			const category = await normalCategory(ctx, categoryId, where);
			if (targets.some((earlier) => earlier.categoryId === category._id)) {
				throw publicError('INVALID_INPUT', `${where} names a Category listed earlier.`);
			}
			if (target !== null) await requireVisible(ctx, category, where);
			await ctx.db.patch('categories', category._id, { target: target ?? undefined });
			targets.push({ categoryId: category._id, target });
		}
		return { targets };
	}
});
