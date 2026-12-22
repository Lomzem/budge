import { type Infer, v } from 'convex/values';

import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import { internalMutation, internalQuery, type QueryCtx } from '../_generated/server';
import { accountRows, readAccounts } from '../accounts/model';
import { budgetMonth, readBudget } from '../budget/model';
import { categoryTree, readCategoryTree, readReadyToAssign } from '../categories/model';
import { publicError } from '../shared/errors';
import { assignedMoney } from '../shared/validators';
import { readTransactions } from '../transactions/functions';
import {
	canUnapprove,
	isApproved,
	markApproved,
	markUnapproved,
	transactionRevisionOf
} from '../transactions/ledger';
import { type AssignedMoney, assignFromRequest } from './budget';
import {
	applyCategoryOperations,
	applyTargetChanges,
	managedCategories,
	type ManagedCategories,
	type SetTargets,
	targetsAnswer
} from './categories';
import { parseApprovalRequest, parseTransactionsQuery } from './parsers';
import {
	appliedProposal,
	type ApplyAnswer,
	carryOutProposal,
	readRecentProposals,
	recentAnswer,
	type RecentProposals,
	refusal,
	takeBackProposal,
	undoAnswer,
	type UndoAnswer
} from './proposals';
import { transactionsAnswer, type TransactionsAnswer } from './wire';

export const accounts = internalQuery({
	args: {},
	returns: accountRows,
	handler: async (ctx) => await readAccounts(ctx)
});

const agentBudgetMonth = v.object({
	...budgetMonth.fields,
	readyToAssignId: v.union(v.id('categories'), v.null())
});

export const budget = internalQuery({
	args: { month: v.string(), today: v.string() },
	returns: agentBudgetMonth,
	handler: async (ctx, args) => ({
		...(await readBudget(ctx, args.month, args.today)),
		readyToAssignId: (await readReadyToAssign(ctx))?._id ?? null
	})
});

export const categories = internalQuery({
	args: {},
	returns: categoryTree,
	handler: async (ctx) => await readCategoryTree(ctx)
});

async function existingId<Table extends 'accounts' | 'categories'>(
	ctx: QueryCtx,
	table: Table,
	text: string | undefined
): Promise<Id<Table> | undefined | null> {
	if (text === undefined) return undefined;
	const id = ctx.db.normalizeId(table, text);
	if (id === null) return null;
	return (await ctx.db.get(table, id)) === null ? null : id;
}

export const transactions = internalQuery({
	args: { parameters: v.string() },
	returns: transactionsAnswer,
	handler: async (ctx, { parameters }): Promise<TransactionsAnswer> => {
		const parsed = parseTransactionsQuery(new URLSearchParams(parameters));
		if ('refused' in parsed) return parsed;
		const { accountId, categoryId, ...filters } = parsed;
		const account = await existingId(ctx, 'accounts', accountId);
		if (account === null) return { refused: 'No Account has that accountId.' };
		const category = await existingId(ctx, 'categories', categoryId);
		if (category === null) return { refused: 'No Category has that categoryId.' };
		const page = await readTransactions(ctx, {
			...filters,
			accountId: account,
			categoryId: category
		});
		return {
			...page,
			page: await Promise.all(
				page.page.map(async (row) => {
					const transaction = await ctx.db.get('transactions', row._id);
					const revision =
						transaction === null ? '' : await transactionRevisionOf(ctx, transaction);
					return { ...row, revision };
				})
			)
		};
	}
});

const approval = v.object({
	approved: v.boolean(),
	updatedCount: v.number(),
	transactionIds: v.array(v.id('transactions'))
});

export type Approval = Infer<typeof approval>;

export const approveTransactions = internalMutation({
	args: { body: v.string() },
	returns: approval,
	handler: async (ctx, { body }): Promise<Approval> => {
		const request = parseApprovalRequest(body);
		if ('refused' in request)
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'invalid_request',
				message: request.refused
			});
		const { approved } = request;
		const transactions: Doc<'transactions'>[] = [];
		for (const [index, text] of request.transactionIds.entries()) {
			const where = `transactionIds[${String(index)}]`;
			const id = ctx.db.normalizeId('transactions', text);
			const transaction = id === null ? null : await ctx.db.get('transactions', id);
			if (transaction === null)
				throw publicError({
					code: 'INVALID_INPUT',
					reason: 'not_found',
					field: 'transaction',
					message: `${where} names no Transaction.`
				});
			if (!approved && !canUnapprove(transaction)) {
				throw publicError({
					code: 'INVALID_INPUT',
					reason: 'reconciled_locked',
					field: 'transaction',
					message: `${where} names a Reconciled Transaction, which cannot be unapproved.`
				});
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

export const assignMoney = internalMutation({
	args: { body: v.string(), keyId: v.string() },
	returns: assignedMoney,
	handler: async (ctx, args): Promise<AssignedMoney> => await assignFromRequest(ctx, args)
});

const CLEANUP_BATCH = 50;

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
			await ctx.scheduler.runAfter(0, internal.agent.functions.clearExpiredRequests, {});
		}
		return null;
	}
});

export const manageCategories = internalMutation({
	args: { body: v.string() },
	returns: managedCategories,
	handler: async (ctx, { body }): Promise<ManagedCategories> =>
		await applyCategoryOperations(ctx, body)
});

export const setTargets = internalMutation({
	args: { body: v.string() },
	returns: targetsAnswer,
	handler: async (ctx, { body }): Promise<SetTargets> => await applyTargetChanges(ctx, body)
});

export const applyProposal = internalMutation({
	args: { body: v.string() },
	returns: v.union(refusal, appliedProposal),
	handler: async (ctx, { body }): Promise<ApplyAnswer> => await carryOutProposal(ctx, body)
});

export const undoProposal = internalMutation({
	args: { body: v.string() },
	returns: v.union(refusal, undoAnswer),
	handler: async (ctx, { body }): Promise<UndoAnswer> => await takeBackProposal(ctx, body)
});

export const recentProposals = internalQuery({
	args: {},
	returns: recentAnswer,
	handler: async (ctx): Promise<RecentProposals> => await readRecentProposals(ctx)
});
