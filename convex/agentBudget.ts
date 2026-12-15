import { v, type Infer } from 'convex/values';

import { internal } from './_generated/api';
import { env, internalMutation } from './_generated/server';
import { assignmentKeyId, sha256Hex } from './lib/agentKey';
import { planFunding } from './lib/assignMoney';
import { assignedMoney, parseAssignRequest } from './lib/assignOperations';
import { readBudgetInput, requireBudgetMonth, updateAssigned } from './lib/budget';
import { requireTodaySomewhere } from './lib/input';
import { publicError } from './lib/publicError';

export type AssignedMoney = Infer<typeof assignedMoney>;

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const CLEANUP_BATCH = 50;

export const assign = internalMutation({
	args: { body: v.string(), keyId: v.string() },
	returns: assignedMoney,
	handler: async (ctx, { body, keyId }): Promise<AssignedMoney> => {
		const fingerprint = env.BUDGE_AGENT_KEY_SHA256;
		if (!fingerprint || keyId !== (await assignmentKeyId(fingerprint))) {
			throw publicError('FORBIDDEN');
		}
		const request = parseAssignRequest(body);
		if ('refused' in request) throw publicError('INVALID_INPUT', request.refused);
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
					throw publicError('INVALID_INPUT', 'requestId already used with different arguments.');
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
});

export const clearExpiredRequests = internalMutation({
	args: {},
	returns: v.null(),
	handler: async (ctx) => {
		const expired = await ctx.db
			.query('agentRequests')
			.withIndex('by_expiresAt', (q) => q.lte('expiresAt', Date.now()))
			.take(CLEANUP_BATCH);
		for (const row of expired) await ctx.db.delete('agentRequests', row._id);
		if (expired.length === CLEANUP_BATCH) {
			await ctx.scheduler.runAfter(0, internal.agentBudget.clearExpiredRequests, {});
		}
		return null;
	}
});
