import { addMonths, monthOf } from '../../src/lib/shared/domain/date';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

export type Counted = Pick<
	Doc<'transactions'>,
	'accountId' | 'date' | 'amount' | 'categoryId' | 'transferTransactionId' | 'split'
>;
type Key = Pick<Doc<'monthlyTotals'>, 'month' | 'accountId' | 'bucket'>;

function keyOf(transaction: Counted): Key {
	return {
		month: monthOf(transaction.date),
		accountId: transaction.accountId,
		bucket:
			transaction.transferTransactionId === undefined
				? (transaction.categoryId ?? 'uncategorized')
				: 'transfer'
	};
}

type Tally = Key & { amount: number; count: number };

export class MonthlyTally {
	readonly #totals = new Map<string, Tally>();

	constructor(current: readonly Tally[] = []) {
		for (const { month, accountId, bucket, amount, count } of current) {
			this.#totals.set(tallyId({ month, accountId, bucket }), {
				month,
				accountId,
				bucket,
				amount,
				count
			});
		}
	}

	count(transaction: Counted, sign: 1 | -1 = 1) {
		if (transaction.split === true) return;
		const key = keyOf(transaction);
		const id = tallyId(key);
		const total = this.#totals.get(id) ?? { ...key, amount: 0, count: 0 };
		total.amount += sign * transaction.amount;
		total.count += sign;
		this.#totals.set(id, total);
	}

	countLines(
		parent: Pick<Counted, 'accountId'>,
		lines: readonly SplitLineCounted[],
		sign: 1 | -1 = 1
	) {
		for (const line of lines) this.count(lineCounted(parent, line), sign);
	}

	rows(): Tally[] {
		return [...this.#totals.values()];
	}
}

function tallyId(key: Key) {
	return `${key.month}|${key.accountId}|${key.bucket}`;
}

type SplitLineCounted = Pick<Doc<'transactionSplits'>, 'date' | 'amount' | 'categoryId'>;

export function lineCounted(
	parent: Pick<Doc<'transactions'>, 'accountId'>,
	line: SplitLineCounted
): Counted {
	return {
		accountId: parent.accountId,
		date: line.date,
		amount: line.amount,
		categoryId: line.categoryId
	};
}

export async function countTransaction(ctx: MutationCtx, transaction: Counted, sign: 1 | -1) {
	await countTransactions(ctx, [transaction], sign);
}

export async function countTransactions(
	ctx: MutationCtx,
	transactions: readonly Counted[],
	sign: 1 | -1
) {
	const changes = new MonthlyTally();
	for (const transaction of transactions) changes.count(transaction, sign);
	for (const { amount: delta, count: counted, ...key } of changes.rows()) {
		const row = await ctx.db
			.query('monthlyTotals')
			.withIndex('by_month_account_bucket', (q) =>
				q.eq('month', key.month).eq('accountId', key.accountId).eq('bucket', key.bucket)
			)
			.unique();
		const amount = (row?.amount ?? 0) + delta;
		const count = (row?.count ?? 0) + counted;
		if (row === null) {
			if (count > 0) await ctx.db.insert('monthlyTotals', { ...key, amount, count });
		} else if (count <= 0) {
			await ctx.db.delete('monthlyTotals', row._id);
		} else {
			await ctx.db.patch('monthlyTotals', row._id, { amount, count });
		}
	}
}

export async function rebuildMonthlyTotals(ctx: MutationCtx) {
	for await (const row of ctx.db.query('monthlyTotals')) {
		await ctx.db.delete('monthlyTotals', row._id);
	}
	const totals = new MonthlyTally();
	for await (const transaction of ctx.db.query('transactions')) {
		totals.count(transaction);
		if (transaction.split !== true) continue;
		const lines = ctx.db
			.query('transactionSplits')
			.withIndex('by_transaction', (q) => q.eq('transactionId', transaction._id));
		for await (const line of lines) totals.countLines(transaction, [line]);
	}
	for (const total of totals.rows()) await ctx.db.insert('monthlyTotals', total);
}

export async function accountBalances(ctx: QueryCtx): Promise<Map<Id<'accounts'>, number>> {
	const balances = new Map<Id<'accounts'>, number>();
	for await (const row of ctx.db.query('monthlyTotals')) {
		balances.set(row.accountId, (balances.get(row.accountId) ?? 0) + row.amount);
	}
	return balances;
}

export async function rebuildTotals(
	ctx: MutationCtx,
	buckets: Iterable<Id<'categories'>>,
	keys: Iterable<Pick<Key, 'month' | 'accountId'>>
) {
	const categories = [...buckets];
	for (const { month, accountId } of keys) {
		for (const bucket of categories) await rebuildTotal(ctx, { month, accountId, bucket });
	}
}

async function rebuildTotal(
	ctx: MutationCtx,
	key: Pick<Key, 'month' | 'accountId'> & { bucket: Id<'categories'> }
) {
	const { month, accountId, bucket } = key;
	const row = await ctx.db
		.query('monthlyTotals')
		.withIndex('by_month_account_bucket', (q) =>
			q.eq('month', month).eq('accountId', accountId).eq('bucket', bucket)
		)
		.unique();
	if (row !== null) await ctx.db.delete('monthlyTotals', row._id);
	let amount = 0;
	let count = 0;
	const transactions = ctx.db.query('transactions').withIndex('by_category_date', (q) =>
		q
			.eq('categoryId', bucket)
			.gte('date', `${month}-01`)
			.lt('date', `${addMonths(month, 1)}-01`)
	);
	for await (const transaction of transactions) {
		if (transaction.accountId !== accountId) continue;
		amount += transaction.amount;
		count += 1;
	}
	const lines = ctx.db.query('transactionSplits').withIndex('by_category_date', (q) =>
		q
			.eq('categoryId', bucket)
			.gte('date', `${month}-01`)
			.lt('date', `${addMonths(month, 1)}-01`)
	);
	for await (const line of lines) {
		const parent = await ctx.db.get('transactions', line.transactionId);
		if (parent?.accountId !== accountId) continue;
		amount += line.amount;
		count += 1;
	}
	if (count > 0) await ctx.db.insert('monthlyTotals', { ...key, amount, count });
}
