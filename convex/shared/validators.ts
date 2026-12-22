import { type Infer, v } from 'convex/values';

import {
	BANK_ERROR_REASONS,
	ERROR_FIELDS,
	ERROR_REASONS
} from '../../src/lib/shared/domain/errorCodes';

export const accountKind = v.union(v.literal('cash'), v.literal('creditCard'));

export const errorDetail = v.object({
	reason: v.union(...ERROR_REASONS.map((reason) => v.literal(reason))),
	field: v.optional(v.union(...ERROR_FIELDS.map((field) => v.literal(field)))),
	meta: v.optional(v.record(v.string(), v.union(v.string(), v.number())))
});

export const bankErrorReason = v.union(...BANK_ERROR_REASONS.map((reason) => v.literal(reason)));

export const bankLastError = v.object({
	at: v.number(),
	message: v.string(),
	reason: v.optional(bankErrorReason)
});

export const webhookKeyValidator = v.object({
	kty: v.string(),
	crv: v.string(),
	x: v.string(),
	y: v.string(),
	expiredAt: v.union(v.number(), v.null())
});

const assignedCategory = v.id('categories');
const assignedAmount = v.number();

export const assignedMoney = v.object({
	month: v.string(),
	readyToAssign: v.number(),
	results: v.array(
		v.union(
			v.object({
				op: v.literal('setAssigned'),
				categoryId: assignedCategory,
				amount: assignedAmount
			}),
			v.object({
				op: v.literal('moveMoney'),
				fromCategoryId: assignedCategory,
				toCategoryId: assignedCategory,
				amount: assignedAmount
			}),
			v.object({
				op: v.literal('cover'),
				categoryId: assignedCategory,
				fromCategoryId: v.union(assignedCategory, v.null()),
				amount: assignedAmount
			}),
			v.object({
				op: v.literal('assignNeeded'),
				categoryId: assignedCategory,
				amount: assignedAmount
			})
		)
	),
	updatedCategories: v.array(
		v.object({ categoryId: assignedCategory, assigned: assignedAmount, available: assignedAmount })
	)
});

export const proposalOutcome = v.union(
	v.literal('applied'),
	v.literal('changed'),
	v.literal('transfer'),
	v.literal('startingBalance'),
	v.literal('split'),
	v.literal('notAllowed')
);

export type ProposalOutcome = Infer<typeof proposalOutcome>;

export const transferOutcome = v.union(
	v.literal('applied'),
	v.literal('changed'),
	v.literal('transfer'),
	v.literal('startingBalance'),
	v.literal('split'),
	v.literal('notEligible')
);

export type TransferOutcome = Infer<typeof transferOutcome>;
