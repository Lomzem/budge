import {
	paginationOptsValidator,
	paginationResultValidator,
	type PaginationOptions,
	type PaginationResult
} from 'convex/server';
import { v, type Infer } from 'convex/values';

import { BANK_CHANGE_LIMIT } from '../../src/lib/features/transactions/domain/bankChanges';
import { BULK_CATEGORIZE_LIMIT } from '../../src/lib/features/transactions/domain/limits';
import { UNAPPROVED_COUNT_LIMIT } from '../../src/lib/features/transactions/domain/unapproved';

import type { Doc, Id } from '../_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from '../_generated/server';
import { requireOwner } from '../shared/owner';
import { publicError } from '../shared/errors';
import { requireIsoDate } from '../shared/input';
import { RowReader, toRow } from './rows';
import {
	canUnapprove,
	categorizeTransaction,
	type CategoryChoice,
	deleteTransaction,
	isApproved,
	markApproved,
	markCleared,
	markUnapproved,
	payeeNameOf,
	requireUnlocked,
	reviewedCounterpart,
	saveTransaction,
	splitLinesOf,
	transactionRevisionOf,
	transferCandidatesOf,
	transferEdit,
	transferRevisionOf,
	transferSnapshot
} from './ledger';

export const transactionRow = v.object({
	_id: v.id('transactions'),
	accountId: v.id('accounts'),
	accountName: v.string(),
	date: v.string(),
	amount: v.number(),
	payeeId: v.union(v.id('payees'), v.null()),
	payeeName: v.union(v.string(), v.null()),
	rememberedCategoryId: v.union(v.id('categories'), v.null()),
	startingBalance: v.boolean(),
	categoryId: v.union(v.id('categories'), v.null()),

	categoryName: v.union(v.string(), v.null()),
	memo: v.union(v.string(), v.null()),

	cleared: v.boolean(),
	reconciled: v.boolean(),
	approved: v.boolean(),
	bankRows: v.array(
		v.object({
			_id: v.id('imports'),
			bankText: v.string(),
			matched: v.boolean(),
			state: v.union(v.literal('linked'), v.literal('changed'), v.literal('removed')),
			date: v.string(),
			amount: v.number()
		})
	),
	moreBankRows: v.boolean(),
	transfer: v.union(
		v.object({
			pairRevision: v.string(),
			transactionId: v.id('transactions'),
			accountId: v.id('accounts'),
			accountName: v.string()
		}),
		v.null()
	),

	splits: v.union(
		v.array(
			v.object({
				categoryId: v.id('categories'),
				categoryName: v.string(),
				amount: v.number(),
				memo: v.union(v.string(), v.null())
			})
		),
		v.null()
	)
});

export const approval = v.union(v.literal('unapproved'), v.literal('approved'));

const listArgs = {
	accountId: v.optional(v.id('accounts')),
	approval: v.optional(approval),
	search: v.optional(v.string()),
	categoryId: v.optional(v.id('categories')),
	uncategorized: v.optional(v.literal(true)),
	payeeId: v.optional(v.id('payees')),
	from: v.optional(v.string()),
	to: v.optional(v.string()),
	splitLines: v.optional(v.boolean()),
	bankChanges: v.optional(v.literal(true)),
	paginationOpts: paginationOptsValidator
};

export const transactionPage = paginationResultValidator(transactionRow);

export const list = query({
	args: listArgs,
	returns: transactionPage,
	handler: async (ctx, args) => {
		await requireOwner(ctx);
		return await readTransactions(ctx, args);
	}
});

export interface TransactionsQuery extends Omit<Filters, 'search' | 'splitLines'> {
	search?: string | undefined;
	splitLines?: boolean | undefined;
	approval?: Approval | undefined;
	bankChanges?: true | undefined;
	paginationOpts: PaginationOptions;
}

export async function readTransactions(
	ctx: QueryCtx,
	{ approval, bankChanges, paginationOpts, ...args }: TransactionsQuery
): Promise<Infer<typeof transactionPage>> {
	const reader = new RowReader(ctx);
	if (args.accountId !== undefined && (await reader.account(args.accountId)) === null) {
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
	}
	const searching = (args.search ?? '').trim() !== '';
	const filters = requireFilters(args);

	const searchOfOnlyPunctuation = searching && filters.search === '';
	if (searchOfOnlyPunctuation) return { page: [], isDone: true, continueCursor: '' };

	if (bankChanges === true && filters.splitLines) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			field: 'splitLines',
			message: 'Bank changes list whole Transactions, not split lines.'
		});
	}
	const result =
		bankChanges === true
			? await withBankChanges(ctx, filters, approval, paginationOpts)
			: await pageOf(ctx, filters, searching, approval, paginationOpts);
	reader.seedTransactions(result.page);
	return {
		...result,
		page: await Promise.all(result.page.map((transaction) => toRow(ctx, transaction, reader)))
	};
}

interface Filters {
	accountId?: Id<'accounts'> | undefined;
	search: string;
	categoryId?: Id<'categories'> | undefined;
	uncategorized?: true | undefined;
	payeeId?: Id<'payees'> | undefined;
	from?: string | undefined;
	to?: string | undefined;
	splitLines: boolean;
}

type Approval = Infer<typeof approval>;

function requireFilters(
	args: Omit<Filters, 'search' | 'splitLines'> & {
		search?: string | undefined;
		splitLines?: boolean | undefined;
	}
): Filters {
	const filters: Filters = {
		...args,
		search: searchTerms(args.search ?? ''),
		splitLines: args.splitLines === true
	};
	if (filters.uncategorized === true && filters.categoryId !== undefined) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			field: 'category',
			message: 'Pick a Category or Uncategorized, not both.'
		});
	}
	if (filters.splitLines && filters.categoryId === undefined) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'required',
			field: 'category',
			message: 'Pick the Category the split lines are in.'
		});
	}
	if (filters.from !== undefined) requireIsoDate(filters.from);
	if (filters.to !== undefined) requireIsoDate(filters.to);
	return filters;
}

async function pageOf(
	ctx: QueryCtx,
	filters: Filters,
	searching: boolean,
	approval: Approval | undefined,
	paginationOpts: PaginationOptions
): Promise<PaginationResult<Doc<'transactions'>>> {
	if (searching) return await searched(ctx, filters, approval, paginationOpts);
	if (filters.splitLines) return await withLinesIn(ctx, filters, approval, paginationOpts);
	const narrowed =
		filters.categoryId !== undefined ||
		filters.uncategorized === true ||
		filters.payeeId !== undefined ||
		filters.from !== undefined ||
		filters.to !== undefined;
	if (approval === 'unapproved' && !narrowed) {
		return await unapproved(ctx, filters.accountId).order('desc').paginate(paginationOpts);
	}
	return await filtered(ctx, filters, approval, paginationOpts);
}

function isUncategorized(transaction: Doc<'transactions'>) {
	return (
		transaction.categoryId === undefined &&
		transaction.split !== true &&
		transaction.transferTransactionId === undefined
	);
}

function hasApproval(transaction: Doc<'transactions'>, approval: Approval | undefined) {
	if (approval === undefined) return true;
	return approval === 'unapproved'
		? transaction.approved === false
		: transaction.approved !== false;
}

function wordsOf(text: string) {
	return text
		.toLowerCase()
		.split(/[^\p{Alphabetic}\p{N}]+/u)
		.filter((word) => word !== '');
}

function hasEveryTerm(searchText: string | undefined, search: string) {
	const words = wordsOf(searchText ?? '');
	const terms = wordsOf(search);
	return terms.every((term, index) =>
		index === terms.length - 1 ? words.some((word) => word.startsWith(term)) : words.includes(term)
	);
}

const MAX_SEARCH_TERMS = 16;

function searchTerms(search: string) {
	return search
		.split(/[^\p{Alphabetic}\p{N}]+/u)
		.filter((term) => term !== '')
		.slice(0, MAX_SEARCH_TERMS)
		.join(' ');
}

const FIRST_DATE = '0000-01-01';
const LAST_DATE = '9999-12-31';

async function searched(
	ctx: QueryCtx,
	filters: Filters,
	approval: Approval | undefined,
	paginationOpts: PaginationOptions
) {
	const { accountId, payeeId, categoryId, from, to } = filters;
	const result = await ctx.db
		.query('transactions')
		.withSearchIndex('search_text', (q) => {
			let search = q.search('searchText', filters.search);
			if (accountId !== undefined) search = search.eq('accountId', accountId);
			if (payeeId !== undefined) search = search.eq('payeeId', payeeId);
			if (filters.splitLines) search = search.eq('split', true);
			else if (categoryId !== undefined) search = search.eq('categoryId', categoryId);
			return search;
		})
		.paginate(paginationOpts);
	const page = [];
	for (const transaction of result.page) {
		if (transaction.date < (from ?? FIRST_DATE) || transaction.date > (to ?? LAST_DATE)) continue;
		if (!hasEveryTerm(transaction.searchText, filters.search)) continue;
		if (!hasApproval(transaction, approval)) continue;
		if (filters.uncategorized === true && !isUncategorized(transaction)) continue;
		if (filters.splitLines) {
			const lines = await splitLinesOf(ctx, transaction._id);
			if (!lines.some((line) => line.categoryId === categoryId)) continue;
		}
		page.push(transaction);
	}
	return { ...result, page };
}

async function withLinesIn(
	ctx: QueryCtx,
	filters: Filters,
	approval: Approval | undefined,
	paginationOpts: PaginationOptions
) {
	const { categoryId, accountId, payeeId, from, to } = filters;
	if (categoryId === undefined)
		throw publicError({ code: 'INVALID_INPUT', reason: 'required', field: 'category' });
	const lines = await ctx.db
		.query('transactionSplits')
		.withIndex('by_category_date', (q) =>
			q
				.eq('categoryId', categoryId)
				.gte('date', from ?? FIRST_DATE)
				.lte('date', to ?? LAST_DATE)
		)
		.order('desc')
		.paginate(paginationOpts);
	const page: Doc<'transactions'>[] = [];
	for (const line of lines.page) {
		const firstLineInTheCategory = (await splitLinesOf(ctx, line.transactionId)).find(
			(other) => other.categoryId === categoryId
		);
		if (firstLineInTheCategory?._id !== line._id) continue;
		const transaction = await ctx.db.get('transactions', line.transactionId);
		if (transaction === null) continue;
		if (accountId !== undefined && transaction.accountId !== accountId) continue;
		if (payeeId !== undefined && transaction.payeeId !== payeeId) continue;
		if (!hasApproval(transaction, approval)) continue;
		page.push(transaction);
	}
	return { ...lines, page };
}

async function filtered(
	ctx: QueryCtx,
	{ accountId, categoryId, uncategorized, payeeId, from, to }: Filters,
	approval: Approval | undefined,
	paginationOpts: PaginationOptions
) {
	return await narrowestIndex(ctx, { accountId, categoryId, uncategorized, payeeId, from, to })
		.order('desc')
		.filter((q) =>
			q.and(
				approval === 'approved' ? q.neq(q.field('approved'), false) : true,
				approval === 'unapproved' ? q.eq(q.field('approved'), false) : true,
				accountId === undefined ? true : q.eq(q.field('accountId'), accountId),
				categoryId === undefined ? true : q.eq(q.field('categoryId'), categoryId),
				uncategorized === true
					? q.and(
							q.eq(q.field('categoryId'), undefined),
							q.neq(q.field('split'), true),
							q.eq(q.field('transferTransactionId'), undefined)
						)
					: true
			)
		)
		.paginate(paginationOpts);
}

function bankChanges(
	ctx: QueryCtx,
	accountId: Id<'accounts'> | undefined,
	from = FIRST_DATE,
	to = LAST_DATE
) {
	const transactions = ctx.db.query('transactions');
	return accountId === undefined
		? transactions.withIndex('by_bankChange_date', (q) =>
				q.eq('bankChange', true).gte('date', from).lte('date', to)
			)
		: transactions.withIndex('by_accountId_bankChange_date', (q) =>
				q.eq('accountId', accountId).eq('bankChange', true).gte('date', from).lte('date', to)
			);
}

async function withBankChanges(
	ctx: QueryCtx,
	filters: Filters,
	approval: Approval | undefined,
	paginationOpts: PaginationOptions
): Promise<PaginationResult<Doc<'transactions'>>> {
	const { accountId, categoryId, uncategorized, payeeId, from, to, search } = filters;
	const result = await bankChanges(ctx, accountId, from, to).order('desc').paginate(paginationOpts);
	return {
		...result,
		page: result.page.filter(
			(transaction) =>
				hasApproval(transaction, approval) &&
				(categoryId === undefined || transaction.categoryId === categoryId) &&
				(uncategorized !== true || isUncategorized(transaction)) &&
				(payeeId === undefined || transaction.payeeId === payeeId) &&
				(search === '' || hasEveryTerm(transaction.searchText, search))
		)
	};
}

export const bankChangeCount = query({
	args: { accountId: v.optional(v.id('accounts')) },
	returns: v.object({ count: v.number(), complete: v.boolean() }),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		const counted = (await bankChanges(ctx, accountId).take(BANK_CHANGE_LIMIT + 1)).length;
		return {
			count: Math.min(counted, BANK_CHANGE_LIMIT),
			complete: counted <= BANK_CHANGE_LIMIT
		};
	}
});

function narrowestIndex(
	ctx: QueryCtx,
	{
		accountId,
		categoryId,
		uncategorized,
		payeeId,
		from,
		to
	}: Omit<Filters, 'search' | 'splitLines'>
) {
	const first = from ?? FIRST_DATE;
	const last = to ?? LAST_DATE;
	const transactions = ctx.db.query('transactions');
	if (payeeId !== undefined) {
		return transactions.withIndex('by_payee_date', (q) =>
			q.eq('payeeId', payeeId).gte('date', first).lte('date', last)
		);
	}
	if (categoryId !== undefined || uncategorized === true) {
		return transactions.withIndex('by_category_date', (q) =>
			q.eq('categoryId', categoryId).gte('date', first).lte('date', last)
		);
	}
	if (accountId !== undefined) {
		return transactions.withIndex('by_account_date', (q) =>
			q.eq('accountId', accountId).gte('date', first).lte('date', last)
		);
	}
	return transactions.withIndex('by_date', (q) => q.gte('date', first).lte('date', last));
}

const splitLines = v.array(
	v.object({ categoryId: v.id('categories'), amount: v.number(), memo: v.string() })
);

const transactionInput = {
	accountId: v.id('accounts'),
	date: v.string(),
	amount: v.number(),
	payee: v.string(),

	categoryId: v.optional(v.id('categories')),
	memo: v.string(),

	splits: v.optional(splitLines),

	transferAccountId: v.optional(v.id('accounts')),

	transferTransactionId: v.optional(v.id('transactions')),
	expectedCandidateRevision: v.optional(v.string()),

	rememberCategory: v.optional(v.boolean())
};

export const create = mutation({
	args: transactionInput,
	returns: v.id('transactions'),
	handler: async (ctx, { rememberCategory = false, ...input }) => {
		await requireOwner(ctx);
		return await saveTransaction(ctx, null, input, { rememberCategory });
	}
});

const savedSplit = v.object({
	accountId: transactionInput.accountId,
	date: transactionInput.date,
	payee: transactionInput.payee,
	memo: transactionInput.memo,
	lines: splitLines
});

async function matchesSavedSplit(
	ctx: QueryCtx,
	transaction: Doc<'transactions'>,
	expected: Infer<typeof savedSplit> | undefined
) {
	if (transaction.split !== true) return expected === undefined;
	if (
		!expected ||
		expected.accountId !== transaction.accountId ||
		expected.date !== transaction.date ||
		expected.memo !== (transaction.memo ?? '') ||
		expected.payee !== ((await payeeNameOf(ctx, transaction)) ?? '')
	)
		return false;
	const saved = await splitLinesOf(ctx, transaction._id);
	return (
		saved.length === expected.lines.length &&
		saved.every((line, index) => {
			const original = expected.lines[index];
			return (
				original?.categoryId === line.categoryId &&
				original.amount === line.amount &&
				original.memo === (line.memo ?? '')
			);
		})
	);
}

export const update = mutation({
	args: {
		transactionId: v.id('transactions'),
		expectedTransfer: v.optional(transferEdit),
		expectedSplit: v.optional(savedSplit),
		...transactionInput
	},
	returns: v.null(),
	handler: async (
		ctx,
		{ transactionId, expectedTransfer, expectedSplit, rememberCategory = false, ...input }
	) => {
		await requireOwner(ctx);
		const transaction = await requireTransaction(ctx, transactionId);
		if (!(await matchesSavedSplit(ctx, transaction, expectedSplit))) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'transaction',
				message:
					'This Transaction or its split lines changed. Close and reopen this Transaction to review it before saving.'
			});
		}
		await saveTransaction(ctx, transaction, input, {
			rememberCategory,
			expectedTransfer: expectedTransfer ?? 'unlinked'
		});
		return null;
	}
});

export const categorize = mutation({
	args: {
		transactionId: v.id('transactions'),
		replaceTransfer: v.optional(transferSnapshot),
		choice: v.union(
			v.object({ kind: v.literal('uncategorized') }),
			v.object({
				kind: v.literal('category'),
				categoryId: v.id('categories'),
				remember: v.optional(v.boolean())
			}),
			v.object({ kind: v.literal('transfer'), accountId: v.id('accounts') })
		)
	},
	returns: v.null(),
	handler: async (ctx, { transactionId, choice, replaceTransfer }) => {
		await requireOwner(ctx);
		const transaction = await requireTransaction(ctx, transactionId);
		await categorizeTransaction(
			ctx,
			transaction,
			choice,
			choice.kind !== 'uncategorized',
			replaceTransfer
		);
		return null;
	}
});

const bulkCategorized = v.object({
	categoryId: v.union(v.id('categories'), v.null()),
	changes: v.array(
		v.object({
			transactionId: v.id('transactions'),
			previousCategoryId: v.union(v.id('categories'), v.null()),
			approvedNow: v.boolean()
		})
	)
});

function requireBulkSize(count: number) {
	if (count > BULK_CATEGORIZE_LIMIT) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'limit_exceeded',
			field: 'transactions',
			meta: { limit: BULK_CATEGORIZE_LIMIT },
			message: `Pick at most ${String(BULK_CATEGORIZE_LIMIT)} Transactions at once.`
		});
	}
}

function choiceOf(categoryId: Id<'categories'> | null): CategoryChoice {
	return categoryId === null ? { kind: 'uncategorized' } : { kind: 'category', categoryId };
}

export const categorizeMany = mutation({
	args: {
		transactionIds: v.array(v.id('transactions')),
		categoryId: v.union(v.id('categories'), v.null()),
		approve: v.boolean()
	},
	returns: bulkCategorized,
	handler: async (ctx, { transactionIds, categoryId, approve }) => {
		await requireOwner(ctx);
		requireBulkSize(transactionIds.length);
		const chosen: Doc<'transactions'>[] = [];
		for (const transactionId of new Set(transactionIds)) {
			const transaction = await requireTransaction(ctx, transactionId);
			if (transaction.split === true || transaction.transferTransactionId !== undefined) {
				throw publicError({
					code: 'INVALID_INPUT',
					reason: 'not_allowed',
					field: 'category',
					message: 'Splits and Transfers keep their Categories. Leave them out and try again.'
				});
			}
			chosen.push(transaction);
		}
		const changes: Infer<typeof bulkCategorized>['changes'] = [];
		for (const transaction of chosen) {
			const previousCategoryId = transaction.categoryId ?? null;
			if (previousCategoryId !== categoryId) {
				await categorizeTransaction(ctx, transaction, choiceOf(categoryId));
			}
			const approvedNow = approve && transaction.approved === false;
			if (approvedNow) await markApproved(ctx, transaction._id);
			if (previousCategoryId !== categoryId || approvedNow) {
				changes.push({ transactionId: transaction._id, previousCategoryId, approvedNow });
			}
		}
		return { categoryId, changes };
	}
});

type BulkChange = Infer<typeof bulkCategorized>['changes'][number];

async function undoOne(
	ctx: MutationCtx,
	categoryId: Id<'categories'> | null,
	{ transactionId, previousCategoryId, approvedNow }: BulkChange,
	exists: (id: Id<'categories'> | null) => Promise<boolean>
): Promise<'restored' | 'kept' | 'untouched'> {
	const transaction = await ctx.db.get('transactions', transactionId);
	if (transaction === null) return 'untouched';
	const keepsBulkCategory =
		transaction.split !== true &&
		transaction.transferTransactionId === undefined &&
		(transaction.categoryId ?? null) === categoryId &&
		previousCategoryId !== categoryId;
	const keepsBulkApproval =
		approvedNow && transaction.approved !== false && transaction.cleared !== 'reconciled';
	const categoryGone = keepsBulkCategory && !(await exists(previousCategoryId));
	if (keepsBulkCategory && !categoryGone) {
		await categorizeTransaction(ctx, transaction, choiceOf(previousCategoryId));
	}
	if (keepsBulkApproval) await markUnapproved(ctx, transactionId);
	if (categoryGone) return 'kept';
	return keepsBulkCategory || keepsBulkApproval ? 'restored' : 'untouched';
}

export const undoCategorizeMany = mutation({
	args: bulkCategorized.fields,
	returns: v.object({ restored: v.number(), kept: v.number() }),
	handler: async (ctx, { categoryId, changes }) => {
		await requireOwner(ctx);
		requireBulkSize(changes.length);
		const stillExists = new Map<Id<'categories'>, boolean>();
		const exists = async (id: Id<'categories'> | null) => {
			if (id === null) return true;
			const known = stillExists.get(id);
			if (known !== undefined) return known;
			const found = (await ctx.db.get('categories', id)) !== null;
			stillExists.set(id, found);
			return found;
		};
		const outcome = { restored: 0, kept: 0, untouched: 0 };
		for (const change of changes) outcome[await undoOne(ctx, categoryId, change, exists)] += 1;
		return { restored: outcome.restored, kept: outcome.kept };
	}
});

export const transferCandidates = query({
	args: { transferAccountId: v.id('accounts'), date: v.string(), amount: v.number() },
	returns: v.array(
		v.object({
			_id: v.id('transactions'),
			revision: v.string(),
			date: v.string(),
			amount: v.number(),
			payeeName: v.union(v.string(), v.null()),
			memo: v.union(v.string(), v.null())
		})
	),
	handler: async (ctx, { transferAccountId, date, amount }) => {
		await requireOwner(ctx);
		if ((await ctx.db.get('accounts', transferAccountId)) === null)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
		requireIsoDate(date);
		const candidates = await transferCandidatesOf(ctx, transferAccountId, date, amount);
		const distance = (other: string) => Math.abs(Date.parse(other) - Date.parse(date));
		candidates.sort((a, b) => distance(a.date) - distance(b.date));
		return await Promise.all(
			candidates.map(async (transaction) => ({
				_id: transaction._id,
				revision: await transactionRevisionOf(ctx, transaction),
				date: transaction.date,
				amount: transaction.amount,
				payeeName: await payeeNameOf(ctx, transaction),
				memo: transaction.memo ?? null
			}))
		);
	}
});

export const remove = mutation({
	args: { transactionId: v.id('transactions') },
	returns: v.null(),
	handler: async (ctx, { transactionId }) => {
		await requireOwner(ctx);
		await deleteTransaction(ctx, await requireTransaction(ctx, transactionId));
		return null;
	}
});

export const setCleared = mutation({
	args: { transactionId: v.id('transactions'), cleared: v.boolean() },
	returns: v.null(),
	handler: async (ctx, { transactionId, cleared }) => {
		await requireOwner(ctx);
		requireUnlocked(
			await requireTransaction(ctx, transactionId),
			'to change whether it is Cleared'
		);
		await markCleared(ctx, transactionId, cleared ? 'cleared' : 'uncleared');
		return null;
	}
});

export const unlock = mutation({
	args: { transactionId: v.id('transactions'), expectedTransfer: v.optional(transferSnapshot) },
	returns: v.union(v.null(), v.object({ pairRevision: v.string() })),
	handler: async (ctx, { transactionId, expectedTransfer }) => {
		await requireOwner(ctx);
		const transaction = await requireTransaction(ctx, transactionId);
		if (transaction.cleared !== 'reconciled') {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'not_reconciled',
				field: 'transaction',
				message: 'This Transaction is not Reconciled.'
			});
		}
		const other = await reviewedCounterpart(ctx, transaction, expectedTransfer ?? 'unlinked');
		await markCleared(ctx, transactionId, 'cleared');
		if (!other) return null;
		const unlocked = await requireTransaction(ctx, transactionId);
		return { pairRevision: await transferRevisionOf(ctx, unlocked, other) };
	}
});

export const approve = mutation({
	args: { transactionId: v.id('transactions') },
	returns: v.null(),
	handler: async (ctx, { transactionId }) => {
		await requireOwner(ctx);
		await requireTransaction(ctx, transactionId);
		await markApproved(ctx, transactionId);
		return null;
	}
});

export const approveAll = mutation({
	args: { accountId: v.optional(v.id('accounts')) },
	returns: v.array(v.id('transactions')),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		const boundedBatch = await unapproved(ctx, accountId).take(UNAPPROVED_COUNT_LIMIT);
		for (const transaction of boundedBatch) {
			await markApproved(ctx, transaction._id);
		}
		return boundedBatch.map((transaction) => transaction._id);
	}
});

export const approveMany = mutation({
	args: { transactionIds: v.array(v.id('transactions')) },
	returns: v.array(v.id('transactions')),
	handler: async (ctx, { transactionIds }) => {
		await requireOwner(ctx);
		if (transactionIds.length > UNAPPROVED_COUNT_LIMIT) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'limit_exceeded',
				field: 'transactions',
				meta: { limit: UNAPPROVED_COUNT_LIMIT },
				message: 'Too many Transactions to approve at once.'
			});
		}
		const approved: Id<'transactions'>[] = [];
		for (const transactionId of new Set(transactionIds)) {
			const transaction = await ctx.db.get('transactions', transactionId);
			if (transaction === null || isApproved(transaction)) continue;
			await markApproved(ctx, transactionId);
			approved.push(transactionId);
		}
		return approved;
	}
});

export const unapprove = mutation({
	args: { transactionIds: v.array(v.id('transactions')) },
	returns: v.number(),
	handler: async (ctx, { transactionIds }) => {
		await requireOwner(ctx);
		if (transactionIds.length > UNAPPROVED_COUNT_LIMIT) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'limit_exceeded',
				field: 'transactions',
				meta: { limit: UNAPPROVED_COUNT_LIMIT },
				message: 'Too many Transactions to unapprove at once.'
			});
		}
		let restored = 0;
		for (const transactionId of transactionIds) {
			const transaction = await ctx.db.get('transactions', transactionId);
			if (transaction === null || !isApproved(transaction)) continue;
			if (!canUnapprove(transaction)) continue;
			await markUnapproved(ctx, transactionId);
			restored += 1;
		}
		return restored;
	}
});

export const unapprovedCount = query({
	args: { accountId: v.optional(v.id('accounts')) },
	returns: v.number(),
	handler: async (ctx, { accountId }) => {
		await requireOwner(ctx);
		return (await unapproved(ctx, accountId).take(UNAPPROVED_COUNT_LIMIT + 1)).length;
	}
});

function unapproved(ctx: QueryCtx, accountId: Id<'accounts'> | undefined) {
	return accountId === undefined
		? ctx.db.query('transactions').withIndex('by_approved_date', (q) => q.eq('approved', false))
		: ctx.db
				.query('transactions')
				.withIndex('by_account_approved_date', (q) =>
					q.eq('accountId', accountId).eq('approved', false)
				);
}

async function requireTransaction(ctx: MutationCtx, transactionId: Id<'transactions'>) {
	const transaction = await ctx.db.get('transactions', transactionId);
	if (transaction === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'transaction' });
	return transaction;
}
