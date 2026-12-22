import { v } from 'convex/values';

import { BANK_ERROR_REASONS, ERROR_FIELDS, ErrorReason } from '../../src/lib/shared/domain/errors';

export const accountKind = v.union(v.literal('cash'), v.literal('creditCard'));

export const errorDetail = v.object({
	reason: v.union(...ErrorReason.literals.map((reason) => v.literal(reason))),
	field: v.optional(v.union(...ERROR_FIELDS.map((field) => v.literal(field)))),
	meta: v.optional(v.record(v.string(), v.union(v.string(), v.number())))
});

export const bankErrorReason = v.union(...BANK_ERROR_REASONS.map((reason) => v.literal(reason)));

export const bankLastError = v.object({
	at: v.number(),
	message: v.string(),
	reason: v.optional(bankErrorReason)
});
