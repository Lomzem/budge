import { v } from 'convex/values';

import type { Doc, Id } from '../_generated/dataModel';
import { mutation, query, type QueryCtx } from '../_generated/server';
import { resolveBankChange as resolve } from './bankChanges';
import { applyBankRows, fileRow, fileSource, importedFields, planImport } from './model';
import { requireOwner } from '../shared/owner';
import { publicError } from '../shared/errors';
import { ImportedPayees } from '../payees/model';
import { payeeNameOf, unmatchBankRow } from '../transactions/ledger';

const candidate = v.object({
	_id: v.id('transactions'),
	date: v.string(),
	amount: v.number(),
	payeeName: v.union(v.string(), v.null()),
	memo: v.union(v.string(), v.null())
});

const previewRow = v.union(
	v.object({
		kind: v.literal('new'),
		candidates: v.optional(v.array(candidate)),
		alike: v.optional(candidate)
	}),
	v.object({ kind: v.literal('skip'), alike: v.optional(candidate) }),
	v.object({
		kind: v.literal('match'),
		transaction: candidate,
		candidates: v.optional(v.array(candidate))
	}),
	v.object({ kind: v.literal('ask'), candidates: v.array(candidate) })
);

const fileArgs = { accountId: v.id('accounts'), source: fileSource, rows: v.array(fileRow) };

function describeTransactions(
	ctx: QueryCtx,
	read: (id: Id<'transactions'>) => Promise<Doc<'transactions'> | null | undefined>
) {
	const payees = new Map<Id<'payees'>, Promise<Doc<'payees'> | null>>();
	const payeeOf = (payeeId: Id<'payees'>) => {
		const known = payees.get(payeeId);
		if (known !== undefined) return known;
		const loading = ctx.db.get('payees', payeeId);
		payees.set(payeeId, loading);
		return loading;
	};
	return async (transactionId: Id<'transactions'>) => {
		const transaction = await read(transactionId);
		if (!transaction)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'transaction' });
		return {
			_id: transaction._id,
			date: transaction.date,
			amount: transaction.amount,
			payeeName: await payeeNameOf(ctx, transaction, payeeOf),
			memo: transaction.memo ?? null
		};
	};
}

export const preview = query({
	args: fileArgs,
	returns: v.array(previewRow),
	handler: async (ctx, { accountId, source, rows }) => {
		await requireOwner(ctx);
		const plan = await planImport(ctx, accountId, source, rows);
		const describe = describeTransactions(ctx, (id) => Promise.resolve(plan.candidates.get(id)));
		const describeAll = async (candidates: Id<'transactions'>[] | undefined) =>
			candidates === undefined ? {} : { candidates: await Promise.all(candidates.map(describe)) };
		const describeAlike = async (alike: Id<'transactions'> | undefined) =>
			alike === undefined ? {} : { alike: await describe(alike) };
		return await Promise.all(
			plan.decisions.map(async (decision) => {
				switch (decision.kind) {
					case 'match':
						return {
							kind: decision.kind,
							transaction: await describe(decision.transactionId),
							...(await describeAll(decision.candidates))
						};
					case 'ask':
						return {
							kind: decision.kind,
							candidates: await Promise.all(decision.candidates.map(describe))
						};
					case 'new':
						return {
							kind: decision.kind,
							...(await describeAll(decision.candidates)),
							...(await describeAlike(decision.alike))
						};
					default:
						return { kind: decision.kind, ...(await describeAlike(decision.alike)) };
				}
			})
		);
	}
});

export const commit = mutation({
	args: { ...fileArgs, includeReview: v.optional(v.boolean()) },
	returns: v.object({
		added: v.number(),
		matched: v.number(),
		skipped: v.number(),
		review: v.optional(v.array(candidate))
	}),
	handler: async (ctx, { accountId, source, rows: input, includeReview }) => {
		await requireOwner(ctx);
		const { rows, decisions, candidates } = await planImport(ctx, accountId, source, input);
		if (decisions.some((decision) => decision.kind === 'ask')) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'required',
				field: 'match',
				message: 'Pick a Match for every row that has more than one.'
			});
		}
		const { transactionIds, ...counts } = await applyBankRows(
			ctx,
			accountId,
			source,
			{ rows, decisions, candidates },
			new ImportedPayees()
		);
		if (!includeReview) return counts;
		const describe = describeTransactions(ctx, (id) => ctx.db.get('transactions', id));
		return { ...counts, review: await Promise.all(transactionIds.map(describe)) };
	}
});

export const unmatch = mutation({
	args: { importId: v.id('imports') },
	returns: v.id('transactions'),
	handler: async (ctx, { importId }) => {
		await requireOwner(ctx);
		const bankRow = await ctx.db.get('imports', importId);
		if (bankRow === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'bankRow' });
		const matchedId = bankRow.transactionId;
		if (!bankRow.matched || matchedId === undefined || bankRow.accountId === undefined) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'bankRow',
				message: 'This bank row is not Matched.'
			});
		}
		if (bankRow.state === 'removed') {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'bankRow',
				message: 'The bank removed this row. Resolve that instead.'
			});
		}
		return await unmatchBankRow(
			ctx,
			importId,
			matchedId,
			await importedFields(ctx, bankRow.accountId, bankRow)
		);
	}
});

export const resolveBankChange = mutation({
	args: { importId: v.id('imports'), keep: v.union(v.literal('bank'), v.literal('mine')) },
	returns: v.null(),
	handler: async (ctx, { importId, keep }) => {
		await requireOwner(ctx);
		await resolve(ctx, importId, keep);
		return null;
	}
});
