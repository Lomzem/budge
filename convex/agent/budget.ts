import type { Infer } from 'convex/values';

import { env, type MutationCtx } from '../_generated/server';
import { planFunding, readBudgetInput, requireBudgetMonth, updateAssigned } from '../budget/model';
import { publicError } from '../shared/errors';
import { requireTodaySomewhere } from '../shared/input';
import type { assignedMoney } from '../shared/validators';
import { assignmentKeyId, sha256Hex } from './key';
import { parseAssignRequest } from './parsers';

export type AssignedMoney = Infer<typeof assignedMoney>;

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export async function assignFromRequest(
	ctx: MutationCtx,
	{ body, keyId }: { body: string; keyId: string }
): Promise<AssignedMoney> {
	const fingerprint = env.BUDGE_AGENT_KEY_SHA256;
	if (!fingerprint || keyId !== (await assignmentKeyId(fingerprint))) {
		throw publicError({ code: 'FORBIDDEN', reason: 'forbidden' });
	}
	const request = parseAssignRequest(body);
	if ('refused' in request)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			message: request.refused
		});
	const { month, today, operations, requestId } = request;
	const now = Date.now();
	const receipt =
		requestId === undefined
			? undefined
			: {
					requestHash: await sha256Hex(JSON.stringify([keyId, requestId])),
					argsHash: await sha256Hex(JSON.stringify([month, operations]))
				};
	if (receipt !== undefined) {
		const previous = await ctx.db
			.query('agentRequests')
			.withIndex('by_requestHash', (q) => q.eq('requestHash', receipt.requestHash))
			.unique();
		if (previous !== null && previous.expiresAt > now) {
			if (previous.argsHash !== receipt.argsHash) {
				throw publicError({
					code: 'INVALID_INPUT',
					reason: 'conflict',
					field: 'requestId',
					message: 'requestId already used with different arguments.'
				});
			}
			return previous.result;
		}
		if (previous !== null) await ctx.db.delete('agentRequests', previous._id);
	}
	requireTodaySomewhere(today, now, "today must be the owner's local date.");
	await requireBudgetMonth(ctx, month);
	const { changedAssigned, ...plan } = planFunding(
		await readBudgetInput(ctx, month, today),
		operations
	);
	for (const [categoryId, assigned] of changedAssigned) {
		await updateAssigned(ctx, month, categoryId, () => assigned);
	}
	const result = { month, ...plan };
	if (receipt !== undefined) {
		await ctx.db.insert('agentRequests', { ...receipt, result, expiresAt: now + RETENTION_MS });
	}
	return result;
}
