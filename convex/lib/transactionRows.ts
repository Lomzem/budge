import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { lastCategoryOf } from './payees';
import {
	allBankRowsOf,
	bankRowsIn,
	payeeNameOf,
	splitLinesOf,
	transferRevisionOf
} from './transactions';

interface BankRowsRead {
	bankRows: Doc<'imports'>[];
	moreBankRows: boolean;
	allRows: readonly Doc<'imports'>[] | undefined;
}

function cached<K, V>(map: Map<K, Promise<V>>, key: K, load: () => Promise<V>): Promise<V> {
	let promise = map.get(key);
	if (promise === undefined) {
		promise = load();
		map.set(key, promise);
	}
	return promise;
}

export class RowReader {
	readonly #ctx: QueryCtx;
	readonly #accounts = new Map<Id<'accounts'>, Promise<Doc<'accounts'> | null>>();
	readonly #categories = new Map<Id<'categories'>, Promise<Doc<'categories'> | null>>();
	readonly #payees = new Map<Id<'payees'>, Promise<Doc<'payees'> | null>>();
	readonly #transactions = new Map<Id<'transactions'>, Promise<Doc<'transactions'> | null>>();
	readonly #bankRows = new Map<Id<'transactions'>, Promise<BankRowsRead>>();

	constructor(ctx: QueryCtx, transactions: readonly Doc<'transactions'>[] = []) {
		this.#ctx = ctx;
		this.seedTransactions(transactions);
	}

	seedTransactions(transactions: readonly Doc<'transactions'>[]) {
		for (const transaction of transactions) {
			this.#transactions.set(transaction._id, Promise.resolve(transaction));
		}
	}

	account(id: Id<'accounts'>): Promise<Doc<'accounts'> | null> {
		return cached(this.#accounts, id, () => this.#ctx.db.get('accounts', id));
	}

	category(id: Id<'categories'>): Promise<Doc<'categories'> | null> {
		return cached(this.#categories, id, () => this.#ctx.db.get('categories', id));
	}

	payee(id: Id<'payees'>): Promise<Doc<'payees'> | null> {
		return cached(this.#payees, id, () => this.#ctx.db.get('payees', id));
	}

	transaction(id: Id<'transactions'>): Promise<Doc<'transactions'> | null> {
		return cached(this.#transactions, id, () => this.#ctx.db.get('transactions', id));
	}

	bankRows(id: Id<'transactions'>): Promise<BankRowsRead> {
		return cached(this.#bankRows, id, () => readBankRows(this.#ctx, id));
	}
}

export async function toRow(
	ctx: QueryCtx,
	transaction: Doc<'transactions'>,
	reader = new RowReader(ctx, [transaction])
) {
	const [{ bankRows, moreBankRows, allRows }, account, category, payee] = await Promise.all([
		reader.bankRows(transaction._id),
		reader.account(transaction.accountId),
		transaction.categoryId === undefined
			? Promise.resolve(null)
			: reader.category(transaction.categoryId),
		transaction.payeeId === undefined ? Promise.resolve(null) : reader.payee(transaction.payeeId)
	]);
	const [payeeName, rememberedCategoryId, transfer, splits] = await Promise.all([
		payeeNameOf(ctx, transaction, () => Promise.resolve(payee)),
		payee === null || transaction.kind === 'startingBalance'
			? Promise.resolve(null)
			: lastCategoryOf(ctx, payee, (categoryId) => reader.category(categoryId)).then(
					(id) => id ?? null
				),
		transferOf(ctx, transaction, reader, allRows),
		splitsOf(ctx, transaction, reader)
	]);
	return {
		_id: transaction._id,
		accountId: transaction.accountId,
		accountName: account?.name ?? '',
		date: transaction.date,
		amount: transaction.amount,
		payeeId: transaction.payeeId ?? null,
		payeeName,
		rememberedCategoryId,
		startingBalance: transaction.kind === 'startingBalance',
		categoryId: transaction.categoryId ?? null,
		categoryName: category?.name ?? null,
		memo: transaction.memo ?? null,
		cleared: transaction.cleared !== 'uncleared',
		reconciled: transaction.cleared === 'reconciled',
		approved: transaction.approved !== false,
		bankRows: bankRows.map((bankRow) => ({
			_id: bankRow._id,
			bankText: bankRow.bankText,
			matched: bankRow.matched,
			state: bankRow.state === 'held' ? ('linked' as const) : bankRow.state,
			date: bankRow.date,
			amount: bankRow.amount
		})),
		moreBankRows,
		transfer,
		splits
	};
}

async function splitsOf(ctx: QueryCtx, transaction: Doc<'transactions'>, reader: RowReader) {
	if (transaction.split !== true) return null;
	return await Promise.all(
		(await splitLinesOf(ctx, transaction._id)).map(async (line) => ({
			categoryId: line.categoryId,
			categoryName: (await reader.category(line.categoryId))?.name ?? '',
			amount: line.amount,
			memo: line.memo ?? null
		}))
	);
}

async function transferOf(
	ctx: QueryCtx,
	transaction: Doc<'transactions'>,
	reader: RowReader,
	allRows: readonly Doc<'imports'>[] | undefined
) {
	if (transaction.transferTransactionId === undefined) return null;
	const counterpart = await reader.transaction(transaction.transferTransactionId);
	if (counterpart === null) return null;
	const [account, counterpartRows] = await Promise.all([
		reader.account(counterpart.accountId),
		reader.bankRows(counterpart._id)
	]);
	return {
		pairRevision: await transferRevisionOf(
			ctx,
			transaction,
			counterpart,
			allRows,
			counterpartRows.allRows
		),
		transactionId: counterpart._id,
		accountId: counterpart.accountId,
		accountName: account?.name ?? ''
	};
}

const BANK_ROWS_SHOWN = 10;

const BANK_ROW_PRIORITY: Record<Doc<'imports'>['state'], number> = {
	changed: 0,
	removed: 1,
	linked: 2,
	held: 3
};

async function readBankRows(
	ctx: QueryCtx,
	transactionId: Id<'transactions'>
): Promise<BankRowsRead> {
	const sample = await allBankRowsOf(ctx, transactionId).take(BANK_ROWS_SHOWN + 1);
	if (sample.length <= BANK_ROWS_SHOWN) {
		const bankRows = sample
			.filter((row) => row.state !== 'held')
			.toSorted((a, b) => BANK_ROW_PRIORITY[a.state] - BANK_ROW_PRIORITY[b.state]);
		return { bankRows, moreBankRows: false, allRows: sample };
	}
	const read: Doc<'imports'>[] = [];
	for (const state of ['changed', 'removed', 'linked'] as const) {
		if (read.length > BANK_ROWS_SHOWN) break;
		read.push(
			...(await bankRowsIn(ctx, transactionId, state).take(BANK_ROWS_SHOWN + 1 - read.length))
		);
	}
	return {
		bankRows: read.slice(0, BANK_ROWS_SHOWN),
		moreBankRows: read.length > BANK_ROWS_SHOWN,
		allRows: undefined
	};
}
