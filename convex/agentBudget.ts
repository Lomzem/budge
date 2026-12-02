import { v, type Infer } from 'convex/values';

import { internalMutation } from './_generated/server';
import { planFunding } from './lib/assignMoney';
import { parseAssignRequest } from './lib/assignOperations';
import { readBudgetInput, requireBudgetMonth, updateAssigned } from './lib/budget';
import { requireTodaySomewhere } from './lib/input';
import { publicError } from './lib/publicError';

const categoryId = v.id('categories');
const amount = v.number();

const assignedMoney = v.object({
	month: v.string(),
	readyToAssign: v.number(),
	results: v.array(
		v.union(
			v.object({ op: v.literal('setAssigned'), categoryId, amount }),
			v.object({
				op: v.literal('moveMoney'),
				fromCategoryId: categoryId,
				toCategoryId: categoryId,
				amount
			}),
			v.object({
				op: v.literal('cover'),
				categoryId,
				fromCategoryId: v.union(categoryId, v.null()),
				amount
			}),
			v.object({ op: v.literal('assignNeeded'), categoryId, amount })
		)
	),
	updatedCategories: v.array(v.object({ categoryId, assigned: amount, available: amount }))
});

export type AssignedMoney = Infer<typeof assignedMoney>;

export const assign = internalMutation({
	args: { body: v.string() },
	returns: assignedMoney,
	handler: async (ctx, { body }): Promise<AssignedMoney> => {
		const request = parseAssignRequest(body);
		if ('refused' in request) throw publicError('INVALID_INPUT', request.refused);
		const { month, today, operations } = request;
		requireTodaySomewhere(today, Date.now(), "today must be the owner's local date.");
		await requireBudgetMonth(ctx, month);
		const { changedAssigned, ...plan } = planFunding(
			await readBudgetInput(ctx, month, today),
			operations
		);
		for (const [categoryId, assigned] of changedAssigned) {
			await updateAssigned(ctx, month, categoryId, () => assigned);
		}
		return { month, ...plan };
	}
});
