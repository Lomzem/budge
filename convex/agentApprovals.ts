import { v, type Infer } from 'convex/values';
import { Result } from 'effect';

import type { Doc } from './_generated/dataModel';
import { internalMutation } from './_generated/server';
import { answered, bodyOf, fieldsAt, ok, problem, textAt, type Parsed } from './lib/agentBody';
import { MAX_APPROVAL_TRANSACTIONS, MIN_BATCH_ITEMS } from './lib/agentLimits';
import type { Refusal } from './lib/agentQuery';
import { publicError } from './lib/publicError';
import { markApproved, markUnapproved } from './lib/transactions';

interface ApprovalRequest {
	transactionIds: string[];
	approved: boolean;
}

function uniqueIds(ids: string[]): Parsed<string[]> {
	const firstIndexOf = new Map<string, number>();
	for (const [index, id] of ids.entries()) {
		const first = firstIndexOf.get(id);
		if (first !== undefined) {
			return problem(
				`transactionIds[${String(index)}] repeats transactionIds[${String(first)}]. List each Transaction once.`
			);
		}
		firstIndexOf.set(id, index);
	}
	return ok(ids);
}

function requestOf(value: unknown): Parsed<ApprovalRequest> {
	return Result.gen(function* () {
		const body = yield* fieldsAt(value, ['transactionIds', 'approved'], 'The request');
		const { transactionIds, approved } = body;
		if (typeof approved !== 'boolean') return yield* problem('approved must be true or false.');
		if (
			!Array.isArray(transactionIds) ||
			transactionIds.length < MIN_BATCH_ITEMS ||
			transactionIds.length > MAX_APPROVAL_TRANSACTIONS
		) {
			return yield* problem(
				`transactionIds must list ${String(MIN_BATCH_ITEMS)} to ${String(MAX_APPROVAL_TRANSACTIONS)} Transaction IDs.`
			);
		}
		const ids = yield* Result.all(
			transactionIds.map((id: unknown, index) => textAt(id, `transactionIds[${String(index)}]`))
		);
		return { transactionIds: yield* uniqueIds(ids), approved };
	});
}

function parseApprovalRequest(text: string): ApprovalRequest | Refusal {
	return answered(Result.flatMap(bodyOf(text), requestOf));
}

const approval = v.object({
	approved: v.boolean(),
	updatedCount: v.number(),
	transactionIds: v.array(v.id('transactions'))
});

export type Approval = Infer<typeof approval>;

const isApproved = (transaction: Doc<'transactions'>) => transaction.approved !== false;

export const set = internalMutation({
	args: { body: v.string() },
	returns: approval,
	handler: async (ctx, { body }): Promise<Approval> => {
		const request = parseApprovalRequest(body);
		if ('refused' in request) throw publicError('INVALID_INPUT', request.refused);
		const { approved } = request;
		const transactions: Doc<'transactions'>[] = [];
		for (const [index, text] of request.transactionIds.entries()) {
			const where = `transactionIds[${String(index)}]`;
			const id = ctx.db.normalizeId('transactions', text);
			const transaction = id === null ? null : await ctx.db.get('transactions', id);
			if (transaction === null)
				throw publicError('INVALID_INPUT', `${where} names no Transaction.`);
			if (!approved && transaction.cleared === 'reconciled') {
				throw publicError(
					'INVALID_INPUT',
					`${where} names a Reconciled Transaction, which stays approved.`
				);
			}
			transactions.push(transaction);
		}
		const changing = transactions.filter((transaction) => isApproved(transaction) !== approved);
		const mark = approved ? markApproved : markUnapproved;
		for (const transaction of changing) await mark(ctx, transaction._id);
		return {
			approved,
			updatedCount: changing.length,
			transactionIds: transactions.map((transaction) => transaction._id)
		};
	}
});
