import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import type { WithoutSystemFields } from 'convex/server';
import { v, type Infer } from 'convex/values';
import { addDays, monthOf } from '../../src/lib/shared/domain/date';
import { MATCH_WINDOW_DAYS } from '../../src/lib/features/imports/domain/matcher';
import { SPLIT_LINE_LIMIT } from '../../src/lib/features/transactions/domain/limits';
import { requireCents, requireIsoDate } from '../shared/input';
import {
	countTransaction,
	countTransactions,
	lineCounted,
	rebuildTotals,
	type Counted
} from './totals';
import { payeeNamed, rememberCategory, rememberRename } from '../payees/model';
import { requireCutoverDate } from '../cutover/model';
import { publicError, type Refusal } from '../shared/errors';

type TransactionFields = Omit<Doc<'transactions'>, '_id' | '_creationTime' | 'approved'> & {
	approved: boolean;
};

interface SplitInput {
	categoryId: Id<'categories'>;
	amount: number;
	memo: string;
}

type SplitLine = Pick<Doc<'transactionSplits'>, 'categoryId' | 'amount' | 'memo'>;

interface TransactionInput {
	accountId: Id<'accounts'>;
	date: string;
	amount: number;
	payee: string;

	categoryId?: Id<'categories'> | undefined;
	memo: string;

	splits?: readonly SplitInput[] | undefined;

	transferAccountId?: Id<'accounts'> | undefined;

	transferTransactionId?: Id<'transactions'> | undefined;
	expectedCandidateRevision?: string | undefined;
}

export async function transactionFields(
	ctx: MutationCtx,
	input: Omit<TransactionInput, 'transferAccountId' | 'transferTransactionId' | 'splits'>
): Promise<Omit<TransactionFields, 'cleared' | 'approved'>> {
	if ((await ctx.db.get('accounts', input.accountId)) === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
	requireIsoDate(input.date);
	const cutoverDate = await requireCutoverDate(ctx);
	if (input.date < cutoverDate) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'date_before_cutover',
			field: 'date',
			meta: { min: cutoverDate },
			message: 'Budge starts on the cutover date; pick a later date.'
		});
	}
	if (input.categoryId !== undefined) {
		await requireCategoryFor(ctx, input.categoryId, input.accountId);
	}
	const payeeId = await payeeNamed(ctx, input.payee);
	const memo = input.memo.trim();
	return {
		accountId: input.accountId,
		date: input.date,
		amount: requireCents(input.amount),
		...(payeeId === undefined ? {} : { payeeId }),
		...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
		...(memo === '' ? {} : { memo })
	};
}

async function requireCategoryFor(
	ctx: MutationCtx,
	categoryId: Id<'categories'>,
	accountId: Id<'accounts'>
) {
	const category = await ctx.db.get('categories', categoryId);
	if (category === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'category' });
	if (category.kind === 'creditCardPayment' && category.accountId !== accountId) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_allowed',
			field: 'category',
			message: "A Payment Category takes only its card's starting debt."
		});
	}
}

async function splitLines(
	ctx: MutationCtx,
	input: Omit<TransactionInput, 'transferAccountId'>
): Promise<SplitLine[]> {
	if (input.splits === undefined || input.splits.length === 0) return [];
	if (input.categoryId !== undefined) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_allowed',
			field: 'category',
			message: 'A split Transaction takes its Categories on its lines.'
		});
	}
	if (input.splits.length < 2 || input.splits.length > SPLIT_LINE_LIMIT) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'out_of_range',
			field: 'splitLines',
			meta: { min: 2, max: SPLIT_LINE_LIMIT },
			message: `A split takes 2 to ${String(SPLIT_LINE_LIMIT)} lines.`
		});
	}
	const lines: SplitLine[] = [];
	let sum = 0;
	for (const split of input.splits) {
		await requireCategoryFor(ctx, split.categoryId, input.accountId);
		const amount = requireCents(split.amount);
		sum += amount;
		const memo = split.memo.trim();
		lines.push({ categoryId: split.categoryId, amount, ...(memo === '' ? {} : { memo }) });
	}
	if (sum !== requireCents(input.amount)) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'split_mismatch',
			message: "The split lines must add up to the Transaction's amount."
		});
	}
	return lines;
}

export function requireUnlocked(
	transaction: Pick<Doc<'transactions'>, 'cleared'>,
	action: string,
	otherSide = false
) {
	if (transaction.cleared === 'reconciled') {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'reconciled_locked',
			field: otherSide ? 'otherSide' : 'transaction',
			message: otherSide
				? `The other side of this Transfer is Reconciled. Unlock it in its Account ${action}.`
				: `This Transaction is Reconciled. Unlock it ${action}.`
		});
	}
}

function requireLockKept(
	existing: Doc<'transactions'> | null,
	fields: Pick<TransactionFields, 'accountId' | 'date' | 'amount'>,
	otherSide = false
) {
	if (
		existing !== null &&
		(existing.accountId !== fields.accountId ||
			existing.date !== fields.date ||
			existing.amount !== fields.amount)
	) {
		requireUnlocked(
			existing,
			otherSide
				? "to change this Transfer's amount or date"
				: 'to change its amount, date, or Account',
			otherSide
		);
	}
}

const STARTING_BALANCE_LABEL = 'Starting Balance';

export async function payeeNameOf(
	ctx: QueryCtx,
	transaction: Pick<Doc<'transactions'>, 'kind' | 'payeeId'>,
	readPayee: (payeeId: Id<'payees'>) => Promise<Doc<'payees'> | null> = (payeeId) =>
		ctx.db.get('payees', payeeId)
): Promise<string | null> {
	if (transaction.kind === 'startingBalance') return STARTING_BALANCE_LABEL;
	if (transaction.payeeId === undefined) return null;
	return (await readPayee(transaction.payeeId))?.name ?? null;
}

function requireStartingBalanceEditable(
	existing: Doc<'transactions'>,
	input: Pick<TransactionInput, 'accountId' | 'payee' | 'splits' | 'transferAccountId'>
) {
	const payee = input.payee.trim();
	const refusals: readonly (readonly [boolean, NonNullable<Refusal['field']>, string])[] = [
		[
			input.accountId !== existing.accountId,
			'account',
			"A starting balance stays in its Account. Set the other Account's starting balance instead."
		],
		[
			(input.splits ?? []).length > 0,
			'category',
			'A starting balance takes one Category. Record the rest as its own Transaction.'
		],
		[
			input.transferAccountId !== undefined,
			'transferAccount',
			'A starting balance cannot be a Transfer. Record the Transfer as its own Transaction.'
		],
		[
			payee !== '' && payee !== STARTING_BALANCE_LABEL,
			'payee',
			'A starting balance has no Payee. Record a Transaction with that Payee instead.'
		]
	];
	const refused = refusals.find(([applies]) => applies);
	if (refused !== undefined)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'starting_balance_locked',
			field: refused[1],
			message: refused[2]
		});
}

function editableInput(
	existing: Doc<'transactions'> | null,
	given: Omit<TransactionInput, 'transferAccountId' | 'transferTransactionId'>,
	transferAccountId: Id<'accounts'> | undefined
) {
	if (existing?.kind !== 'startingBalance') return given;
	requireStartingBalanceEditable(existing, { ...given, transferAccountId });
	return { ...given, payee: '' };
}

export const transferSnapshot = v.object({
	pairRevision: v.string(),
	transactionId: v.id('transactions'),
	accountId: v.id('accounts'),
	amount: v.number(),
	editedAccountId: v.id('accounts'),
	date: v.string(),
	memo: v.string()
});

export const transferEdit = transferSnapshot.extend({
	intent: v.union(v.literal('keep'), v.literal('replace'))
});

type ExpectedTransfer = Infer<typeof transferEdit> | 'unlinked';

async function matchesTransfer(
	ctx: QueryCtx,
	existing: Doc<'transactions'>,
	other: Doc<'transactions'>,
	expected: Infer<typeof transferSnapshot>
) {
	return (
		expected.transactionId === other._id &&
		expected.accountId === other.accountId &&
		expected.amount === other.amount &&
		expected.editedAccountId === existing.accountId &&
		expected.date === existing.date &&
		expected.memo === (existing.memo ?? '') &&
		expected.pairRevision === (await transferRevisionOf(ctx, existing, other))
	);
}

function transferChanged(): never {
	throw publicError({
		code: 'INVALID_INPUT',
		reason: 'conflict',
		field: 'transfer',
		message: 'The Transfer changed. Close and reopen this Transaction to review it before saving.'
	});
}

export async function reviewedCounterpart(
	ctx: QueryCtx,
	existing: Doc<'transactions'> | null,
	expected: Infer<typeof transferSnapshot> | 'unlinked' | undefined
) {
	if (existing?.transferTransactionId === undefined) {
		if (expected && expected !== 'unlinked') transferChanged();
		return null;
	}
	if (expected === 'unlinked') transferChanged();
	const other = await ctx.db.get('transactions', existing.transferTransactionId);
	if (
		other === null ||
		other.transferTransactionId !== existing._id ||
		other.amount !== -existing.amount ||
		other.date !== existing.date ||
		other.memo !== existing.memo ||
		(expected && !(await matchesTransfer(ctx, existing, other, expected)))
	) {
		transferChanged();
	}
	return other;
}

function requireSameTarget(
	other: Doc<'transactions'>,
	{ transferAccountId, transferTransactionId }: TransactionInput,
	expected: ExpectedTransfer | undefined
) {
	if (expected !== 'unlinked' && expected?.intent === 'replace') return;
	if (
		transferAccountId !== other.accountId ||
		(transferTransactionId !== undefined && transferTransactionId !== other._id)
	) {
		transferChanged();
	}
}

interface SaveOptions {
	approve?: boolean;
	expectedTransfer?: ExpectedTransfer;

	rememberCategory: boolean;
}

export async function saveTransaction(
	ctx: MutationCtx,
	existing: Doc<'transactions'> | null,
	change: TransactionInput,
	{ approve = true, rememberCategory, expectedTransfer }: SaveOptions
): Promise<Id<'transactions'>> {
	const { transferAccountId, transferTransactionId, expectedCandidateRevision, ...given } = change;
	const counterpart = await reviewedCounterpart(ctx, existing, expectedTransfer);
	if (counterpart) requireSameTarget(counterpart, change, expectedTransfer);
	const input = editableInput(existing, given, transferAccountId);
	const lines = await splitLines(ctx, input);
	const fields: TransactionFields = {
		...(await transactionFields(ctx, input)),
		...(lines.length === 0 ? {} : { split: true }),
		cleared: existing?.cleared ?? 'uncleared',
		approved: approve || existing?.approved !== false
	};
	requireLockKept(existing, fields);
	await rememberPayee(ctx, existing, fields, rememberCategory);
	if (transferAccountId === undefined) {
		if (transferTransactionId !== undefined || expectedCandidateRevision !== undefined) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'required',
				field: 'transferAccount',
				message: 'Pick the Account to transfer with.'
			});
		}
		if (counterpart !== null) await deleteOtherSide(ctx, counterpart);
		if (existing === null) return await insertWithLines(ctx, fields, lines);
		await replaceWithLines(ctx, existing, fields, lines);
		return existing._id;
	}

	await requireTransfer(ctx, transferAccountId, fields, lines);
	const otherSide = await otherSideOf(ctx, existing, counterpart, transferAccountId, change);
	const other = otherSideFields(transferAccountId, fields, otherSide);
	requireLockKept(otherSide.existing, other, true);
	return await writeTransfer(
		ctx,
		{ existing, fields },
		{ existing: otherSide.existing, fields: other }
	);
}

export type CategoryChoice =
	| { kind: 'uncategorized' }
	| { kind: 'category'; categoryId: Id<'categories'>; remember?: boolean | undefined }
	| { kind: 'transfer'; accountId: Id<'accounts'> };

async function keptFields(ctx: MutationCtx, existing: Doc<'transactions'>) {
	return {
		accountId: existing.accountId,
		date: existing.date,
		amount: existing.amount,
		payee: (await payeeNameOf(ctx, existing)) ?? '',
		memo: existing.memo ?? ''
	};
}

export async function categorizeTransaction(
	ctx: MutationCtx,
	existing: Doc<'transactions'>,
	choice: CategoryChoice,
	approve = false,
	replaceTransfer?: Infer<typeof transferSnapshot>
) {
	if (existing.split === true) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_allowed',
			field: 'category',
			message: 'A split Transaction takes its Categories on its lines.'
		});
	}
	const kept = await keptFields(ctx, existing);
	await saveTransaction(
		ctx,
		existing,
		{
			...kept,
			...(choice.kind === 'category' ? { categoryId: choice.categoryId } : {}),
			...(choice.kind === 'transfer' ? { payee: '', transferAccountId: choice.accountId } : {})
		},
		{
			approve,
			...(replaceTransfer && { expectedTransfer: { ...replaceTransfer, intent: 'replace' } }),
			rememberCategory: choice.kind === 'category' && choice.remember === true
		}
	);
}

export async function recategorizeSplitLine(
	ctx: MutationCtx,
	existing: Doc<'transactions'>,
	line: number,
	categoryId: Id<'categories'>
) {
	const lines = await splitLinesOf(ctx, existing._id);
	await saveTransaction(
		ctx,
		existing,
		{
			...(await keptFields(ctx, existing)),
			splits: lines.map((split, index) => ({
				categoryId: index === line ? categoryId : split.categoryId,
				amount: split.amount,
				memo: split.memo ?? ''
			}))
		},
		{ approve: false, rememberCategory: false }
	);
}

async function rememberPayee(
	ctx: MutationCtx,
	existing: Doc<'transactions'> | null,
	fields: TransactionFields,
	rememberItsCategory: boolean
) {
	const { payeeId, categoryId } = fields;
	if (rememberItsCategory) {
		if (payeeId === undefined || categoryId === undefined) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'required',
				field: 'payee',
				message: 'Only a Category given to a Payee can be remembered.'
			});
		}
		await rememberCategory(ctx, payeeId, categoryId);
	}
	if (payeeId === undefined) return;
	if (existing === null || existing.payeeId === payeeId) return;
	for await (const bankRow of allBankRowsOf(ctx, existing._id)) {
		await rememberRename(ctx, bankRow.bankText, payeeId);
	}
}

function transferAccountsProblem(
	firstAccount: Pick<Doc<'accounts'>, '_id' | 'kind'>,
	secondAccount: Pick<Doc<'accounts'>, '_id' | 'kind'>,
	firstAmount: number
): Pick<Refusal, 'reason' | 'field' | 'message'> | null {
	if (secondAccount._id === firstAccount._id) {
		return {
			reason: 'same_account_transfer',
			field: 'transferAccount',
			message: 'Pick another Account to transfer with.'
		};
	}
	if (firstAccount.kind !== 'cash' && secondAccount.kind !== 'cash') {
		return {
			reason: 'cash_account_required',
			field: 'transferAccount',
			message: 'A Transfer needs a Cash Account on one side.'
		};
	}
	const cashSideAmount = firstAccount.kind === 'cash' ? firstAmount : -firstAmount;
	if ((firstAccount.kind !== 'cash' || secondAccount.kind !== 'cash') && cashSideAmount > 0) {
		return {
			reason: 'card_payment_direction',
			field: 'amount',
			message: 'A card payment moves money from a Cash Account.'
		};
	}
	return null;
}

async function requireTransfer(
	ctx: MutationCtx,
	transferAccountId: Id<'accounts'>,
	fields: TransactionFields,
	lines: SplitLine[]
) {
	const otherAccount = await ctx.db.get('accounts', transferAccountId);
	if (otherAccount === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
	const account = await ctx.db.get('accounts', fields.accountId);
	if (account === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
	const problem = transferAccountsProblem(account, otherAccount, fields.amount);
	if (problem !== null) throw publicError({ code: 'INVALID_INPUT', ...problem });
	if (fields.categoryId !== undefined || fields.payeeId !== undefined || lines.length > 0) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_allowed',
			field: 'category',
			message: 'A Transfer has no Category or Payee.'
		});
	}
}

interface OtherSide {
	existing: Doc<'transactions'> | null;

	linking: boolean;
}

async function otherSideOf(
	ctx: MutationCtx,
	existing: Doc<'transactions'> | null,
	counterpart: Doc<'transactions'> | null,
	transferAccountId: Id<'accounts'>,
	{ transferTransactionId, expectedCandidateRevision, date, amount }: TransactionInput
): Promise<OtherSide> {
	if (transferTransactionId === undefined || transferTransactionId === counterpart?._id) {
		if (expectedCandidateRevision !== undefined) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'required',
				field: 'import',
				message: 'Choose the import to link.'
			});
		}
		return { existing: counterpart, linking: false };
	}
	if (transferTransactionId === existing?._id) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_allowed',
			field: 'import',
			message: 'A Transfer cannot link a Transaction to itself.'
		});
	}
	const candidates = await transferCandidatesOf(ctx, transferAccountId, date, amount);
	const linked = candidates.find((candidate) => candidate._id === transferTransactionId);
	if (linked === undefined) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_found',
			field: 'import',
			message: 'Link an imported Transaction with the opposite amount, within 10 days.'
		});
	}
	if (expectedCandidateRevision !== (await transactionRevisionOf(ctx, linked))) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'conflict',
			field: 'import',
			message: 'The import changed. Review it before saving again.'
		});
	}
	if (counterpart !== null) await deleteOtherSide(ctx, counterpart);
	return { existing: linked, linking: true };
}

function otherSideFields(
	transferAccountId: Id<'accounts'>,
	fields: TransactionFields,
	{ existing, linking }: OtherSide
): TransactionFields {
	return {
		accountId: transferAccountId,
		date: fields.date,
		amount: -fields.amount,
		...(fields.memo === undefined ? {} : { memo: fields.memo }),
		cleared: existing?.cleared ?? 'uncleared',
		approved: linking || existing?.approved !== false
	};
}

function isWithinTransferWindow(firstDate: string, secondDate: string): boolean {
	return (
		secondDate >= addDays(firstDate, -MATCH_WINDOW_DAYS) &&
		secondDate <= addDays(firstDate, MATCH_WINDOW_DAYS)
	);
}

function isPlainUnlinked(transaction: Doc<'transactions'>): boolean {
	return (
		transaction.transferTransactionId === undefined &&
		transaction.kind === undefined &&
		transaction.split !== true
	);
}

type SystemField = '_id' | '_creationTime';
type DerivedTransactionField = 'searchText' | 'bankChange';
type FixedBankRowField =
	| 'source'
	| 'sourceId'
	| 'accountId'
	| 'connectionAccountId'
	| 'merchantName'
	| 'transactionId';
type RevisedTransaction = Record<
	Exclude<keyof Doc<'transactions'>, SystemField | DerivedTransactionField>,
	unknown
>;
type RevisedBankRow = { id: Id<'imports'> } & Record<
	Exclude<keyof Doc<'imports'>, SystemField | FixedBankRowField>,
	unknown
>;

function revisionFields(transaction: Doc<'transactions'>, rows: readonly Doc<'imports'>[]) {
	const bankRows: RevisedBankRow[] = rows.map((bankRow) => ({
		id: bankRow._id,
		state: bankRow.state,
		date: bankRow.date,
		amount: bankRow.amount,
		bankText: bankRow.bankText,
		matched: bankRow.matched
	}));
	bankRows.sort((a, b) => a.id.localeCompare(b.id));
	const revised: RevisedTransaction = {
		accountId: transaction.accountId,
		date: transaction.date,
		amount: transaction.amount,
		payeeId: transaction.payeeId ?? null,
		categoryId: transaction.categoryId ?? null,
		memo: transaction.memo ?? null,
		cleared: transaction.cleared,
		approved: transaction.approved !== false,
		split: transaction.split === true,
		kind: transaction.kind ?? null,
		transferTransactionId: transaction.transferTransactionId ?? null
	};
	return { ...revised, bankRows };
}

async function revisionOf(fields: object) {
	const payload = JSON.stringify(fields);
	const digest = new Uint8Array(
		await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
	);
	return Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function transactionRevisionOf(ctx: QueryCtx, transaction: Doc<'transactions'>) {
	return await revisionOf(revisionFields(transaction, await bankRowsOf(ctx, transaction._id)));
}

function transferSideExceptAmountAndDate(
	transaction: Doc<'transactions'>,
	rows: readonly Doc<'imports'>[]
) {
	return { ...revisionFields(transaction, rows), amount: undefined, date: undefined };
}

export async function transferRevisionOf(
	ctx: QueryCtx,
	edited: Doc<'transactions'>,
	other: Doc<'transactions'>,
	editedRows?: readonly Doc<'imports'>[],
	otherRows?: readonly Doc<'imports'>[]
) {
	const [first, second] = await Promise.all([
		editedRows ?? bankRowsOf(ctx, edited._id),
		otherRows ?? bankRowsOf(ctx, other._id)
	]);
	return await revisionOf({
		edited: transferSideExceptAmountAndDate(edited, first),
		other: transferSideExceptAmountAndDate(other, second)
	});
}

export async function canLinkImportedTransfer(
	ctx: QueryCtx,
	first: Doc<'transactions'>,
	second: Doc<'transactions'>
): Promise<boolean> {
	if (first._id === second._id || second.amount !== -first.amount) return false;
	if (!isPlainUnlinked(first) || !isPlainUnlinked(second)) return false;
	if (!isWithinTransferWindow(first.date, second.date)) return false;
	if (second.cleared === 'reconciled' && second.date !== first.date) return false;
	const firstAccount = await ctx.db.get('accounts', first.accountId);
	const secondAccount = await ctx.db.get('accounts', second.accountId);
	if (firstAccount === null || secondAccount === null) return false;
	if (transferAccountsProblem(firstAccount, secondAccount, first.amount) !== null) return false;
	return (await hasBankRow(ctx, first._id)) && (await hasBankRow(ctx, second._id));
}

export async function linkImportedTransfer(
	ctx: MutationCtx,
	first: Doc<'transactions'>,
	second: Doc<'transactions'>
): Promise<{ firstRevision: string; secondRevision: string }> {
	const sharedMemo = first.memo === undefined ? {} : { memo: first.memo };
	const firstFields: TransactionFields = {
		accountId: first.accountId,
		date: first.date,
		amount: first.amount,
		...sharedMemo,
		cleared: first.cleared,
		approved: first.approved !== false
	};
	const secondFields: TransactionFields = {
		accountId: second.accountId,
		date: first.date,
		amount: -first.amount,
		...sharedMemo,
		cleared: second.cleared,
		approved: second.approved !== false
	};
	await writeTransfer(
		ctx,
		{ existing: first, fields: firstFields },
		{ existing: second, fields: secondFields }
	);
	const linkedFirst = await ctx.db.get('transactions', first._id);
	const linkedSecond = await ctx.db.get('transactions', second._id);
	if (linkedFirst === null || linkedSecond === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'transaction' });
	return {
		firstRevision: await transactionRevisionOf(ctx, linkedFirst),
		secondRevision: await transactionRevisionOf(ctx, linkedSecond)
	};
}

interface RestoredTransferSide {
	existing: Doc<'transactions'>;
	date: string;
	payeeId?: Id<'payees'> | undefined;
	categoryId: Id<'categories'> | null;
	memo?: string | undefined;
}

function restoredFieldsOf(side: RestoredTransferSide): TransactionFields {
	return {
		accountId: side.existing.accountId,
		date: side.date,
		amount: side.existing.amount,
		...(side.payeeId === undefined ? {} : { payeeId: side.payeeId }),
		...(side.categoryId === null ? {} : { categoryId: side.categoryId }),
		...(side.memo === undefined ? {} : { memo: side.memo }),
		cleared: side.existing.cleared,
		approved: side.existing.approved !== false
	};
}

export async function unlinkTransfer(
	ctx: MutationCtx,
	first: RestoredTransferSide,
	second: RestoredTransferSide
) {
	for (const side of [first, second]) await takeOut(ctx, side.existing);
	const firstFields = restoredFieldsOf(first);
	const secondFields = restoredFieldsOf(second);
	await ctx.db.replace('transactions', first.existing._id, firstFields);
	await ctx.db.replace('transactions', second.existing._id, secondFields);
	await countTransaction(ctx, firstFields, 1);
	await countTransaction(ctx, secondFields, 1);
	await refreshDerivedFields(ctx, first.existing._id);
	await refreshDerivedFields(ctx, second.existing._id);
}

export async function transferCandidatesOf(
	ctx: QueryCtx,
	accountId: Id<'accounts'>,
	date: string,
	amount: number
) {
	const candidates: Doc<'transactions'>[] = [];
	const nearby = ctx.db
		.query('transactions')
		.withIndex('by_account_date', (q) =>
			q
				.eq('accountId', accountId)
				.gte('date', addDays(date, -MATCH_WINDOW_DAYS))
				.lte('date', addDays(date, MATCH_WINDOW_DAYS))
		);
	for await (const transaction of nearby) {
		if (transaction.amount !== -amount || !isPlainUnlinked(transaction)) {
			continue;
		}
		if (!(await hasBankRow(ctx, transaction._id))) continue;
		candidates.push(transaction);
	}
	return candidates;
}

interface Side {
	existing: Doc<'transactions'> | null;
	fields: TransactionFields;
}

async function writeTransfer(ctx: MutationCtx, first: Side, second: Side) {
	for (const { existing } of [first, second]) {
		if (existing === null) continue;
		if (existing.transferTransactionId === undefined && !isPlainUnlinked(existing)) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'not_allowed',
				field: 'transfer',
				message: 'A split or starting balance cannot become a Transfer.'
			});
		}
		await takeOut(ctx, existing);
	}
	const firstId = first.existing?._id ?? (await ctx.db.insert('transactions', first.fields));
	const secondFields = { ...second.fields, transferTransactionId: firstId };
	let secondId;
	if (second.existing === null) {
		secondId = await ctx.db.insert('transactions', secondFields);
	} else {
		secondId = second.existing._id;
		await ctx.db.replace('transactions', secondId, secondFields);
	}
	const firstFields = { ...first.fields, transferTransactionId: secondId };
	await ctx.db.replace('transactions', firstId, firstFields);
	await countTransaction(ctx, firstFields, 1);
	await countTransaction(ctx, secondFields, 1);
	await refreshDerivedFields(ctx, firstId);
	await refreshDerivedFields(ctx, secondId);
	return firstId;
}

export async function insertTransaction(ctx: MutationCtx, fields: TransactionFields) {
	return await insertWithLines(ctx, fields, []);
}

async function insertWithLines(
	ctx: MutationCtx,
	fields: TransactionFields,
	lines: readonly SplitLine[]
) {
	const id = await insertCounted(ctx, fields, lines);
	await refreshDerivedFields(ctx, id);
	return id;
}

async function insertCounted(
	ctx: MutationCtx,
	fields: TransactionFields,
	lines: readonly SplitLine[]
) {
	const id = await ctx.db.insert('transactions', fields);
	await putIn(ctx, id, fields, lines);
	return id;
}

export async function replaceTransaction(
	ctx: MutationCtx,
	existing: Doc<'transactions'>,
	fields: TransactionFields
) {
	await replaceWithLines(ctx, existing, fields, []);
}

async function replaceWithLines(
	ctx: MutationCtx,
	existing: Doc<'transactions'>,
	fields: TransactionFields,
	lines: readonly SplitLine[]
) {
	await takeOut(ctx, existing);
	await ctx.db.replace(
		'transactions',
		existing._id,
		existing.kind === undefined ? fields : { ...fields, kind: existing.kind }
	);
	await putIn(ctx, existing._id, fields, lines);
	await refreshDerivedFields(ctx, existing._id);
}

export type ImportedFields = Omit<TransactionFields, 'cleared' | 'approved'>;

type IncomingBankRow = Omit<
	Doc<'imports'>,
	'_id' | '_creationTime' | 'accountId' | 'transactionId' | 'matched' | 'state' | 'merchantName'
> & { accountId: Id<'accounts'>; heldId?: Id<'imports'> | undefined };

export async function addImportedTransaction(
	ctx: MutationCtx,
	fields: ImportedFields,
	bankRow: IncomingBankRow
) {
	const transactionId = await insertCounted(
		ctx,
		{ ...fields, cleared: 'cleared', approved: false },
		[]
	);
	await attachBankRow(ctx, transactionId, false, bankRow);
	return transactionId;
}

export async function matchBankRow(
	ctx: MutationCtx,
	transactionId: Id<'transactions'>,
	bankRow: IncomingBankRow
) {
	const matched = await ctx.db.get('transactions', transactionId);
	await ctx.db.patch('transactions', transactionId, {
		cleared: matched?.cleared === 'reconciled' ? 'reconciled' : 'cleared',
		approved: false
	});
	await attachBankRow(ctx, transactionId, true, bankRow);
}

async function attachBankRow(
	ctx: MutationCtx,
	transactionId: Id<'transactions'>,
	matched: boolean,
	{ heldId, ...bankRow }: IncomingBankRow
) {
	if (heldId === undefined) {
		await ctx.db.insert('imports', { ...bankRow, transactionId, matched, state: 'linked' });
	} else {
		await ctx.db.patch('imports', heldId, {
			accountId: bankRow.accountId,
			transactionId,
			matched,
			state: 'linked',
			merchantName: undefined
		});
	}
	await refreshDerivedFields(ctx, transactionId);
}

export async function unmatchBankRow(
	ctx: MutationCtx,
	bankRowId: Id<'imports'>,
	matchedId: Id<'transactions'>,
	fields: ImportedFields
) {
	const matched = await ctx.db.get('transactions', matchedId);
	if (matched !== null) requireUnlocked(matched, 'to unmatch it');
	const transactionId = await insertCounted(
		ctx,
		{ ...fields, cleared: 'cleared', approved: false },
		[]
	);
	await ctx.db.patch('imports', bankRowId, { transactionId, matched: false, state: 'linked' });
	await refreshDerivedFields(ctx, transactionId);
	await refreshDerivedFields(ctx, matchedId);
	if (!(await hasBankRow(ctx, matchedId))) {
		await ctx.db.patch('transactions', matchedId, { cleared: 'uncleared', approved: true });
	}
	return transactionId;
}

export async function keepAfterBankRemoval(
	ctx: MutationCtx,
	bankRowId: Id<'imports'>,
	transactionId: Id<'transactions'>
) {
	await ctx.db.patch('imports', bankRowId, { transactionId: undefined, matched: false });
	await ctx.db.patch('transactions', transactionId, { approved: true });
	await refreshDerivedFields(ctx, transactionId);
}

interface BankRowChange {
	date?: string;
	amount?: number;
	bankText?: string;
	merchantName?: string | undefined;
	state?: Doc<'imports'>['state'];
}

export async function updateBankRow(
	ctx: MutationCtx,
	bankRow: Pick<Doc<'imports'>, '_id' | 'bankText' | 'transactionId'>,
	change: BankRowChange
) {
	await ctx.db.patch('imports', bankRow._id, change);
	const bankTextChanged = change.bankText !== undefined && change.bankText !== bankRow.bankText;
	const derivedChanged = bankTextChanged || change.state !== undefined;
	if (derivedChanged && bankRow.transactionId !== undefined) {
		await refreshDerivedFields(ctx, bankRow.transactionId);
	}
}

export async function holdBankRow(
	ctx: MutationCtx,
	bankRow: Omit<Doc<'imports'>, '_id' | '_creationTime' | 'transactionId' | 'matched' | 'state'>
) {
	await ctx.db.insert('imports', { ...bankRow, matched: false, state: 'held' });
}

export async function dropHeldBankRow(ctx: MutationCtx, heldId: Id<'imports'>) {
	await ctx.db.delete('imports', heldId);
}

export async function markCleared(
	ctx: MutationCtx,
	transactionId: Id<'transactions'>,
	cleared: Doc<'transactions'>['cleared']
) {
	await ctx.db.patch('transactions', transactionId, { cleared });
}

export const isApproved = (transaction: Doc<'transactions'>) => transaction.approved !== false;

export const canUnapprove = (transaction: Doc<'transactions'>) =>
	transaction.cleared !== 'reconciled';

export async function markApproved(ctx: MutationCtx, transactionId: Id<'transactions'>) {
	await ctx.db.patch('transactions', transactionId, { approved: true });
}

export async function markUnapproved(ctx: MutationCtx, transactionId: Id<'transactions'>) {
	await ctx.db.patch('transactions', transactionId, { approved: false });
}

export async function recategorizeTransactions(
	ctx: MutationCtx,
	from: Id<'categories'>,
	to: Id<'categories'>
) {
	const monthAccountKeysMoved = new Map<string, { month: string; accountId: Id<'accounts'> }>();
	const transactions = ctx.db
		.query('transactions')
		.withIndex('by_category_date', (q) => q.eq('categoryId', from));
	for await (const transaction of transactions) {
		const key = { month: monthOf(transaction.date), accountId: transaction.accountId };
		monthAccountKeysMoved.set(`${key.month}|${key.accountId}`, key);
		await ctx.db.patch('transactions', transaction._id, { categoryId: to });
	}
	const lines = ctx.db
		.query('transactionSplits')
		.withIndex('by_category_date', (q) => q.eq('categoryId', from));
	for await (const line of lines) {
		const parent = await ctx.db.get('transactions', line.transactionId);
		if (parent === null) continue;
		const key = { month: monthOf(line.date), accountId: parent.accountId };
		monthAccountKeysMoved.set(`${key.month}|${key.accountId}`, key);
		await ctx.db.patch('transactionSplits', line._id, { categoryId: to });
	}
	await rebuildTotals(ctx, [from, to], monthAccountKeysMoved.values());
}

export const PAYEE_RENAME_BATCH = 50;

export async function refreshPayeeSearchText(
	ctx: MutationCtx,
	payeeId: Id<'payees'>,
	cursor: string | null
) {
	const { page, isDone, continueCursor } = await ctx.db
		.query('transactions')
		.withIndex('by_payee_date', (q) => q.eq('payeeId', payeeId))
		.paginate({ numItems: PAYEE_RENAME_BATCH, cursor });
	for (const transaction of page) await refreshDerivedFields(ctx, transaction._id);
	if (!isDone) {
		await ctx.scheduler.runAfter(0, internal.payees.functions.refreshSearchText, {
			payeeId,
			cursor: continueCursor
		});
	}
}

const DERIVED_REBUILD_BATCH = 50;

export async function rebuildDerivedFields(ctx: MutationCtx, cursor: string | null) {
	const { page, isDone, continueCursor } = await ctx.db
		.query('transactions')
		.paginate({ numItems: DERIVED_REBUILD_BATCH, cursor });
	for (const transaction of page) await refreshDerivedFields(ctx, transaction._id);
	return isDone ? null : continueCursor;
}

export async function convertToStartingBalance(
	ctx: MutationCtx,
	transactionId: Id<'transactions'>
) {
	await ctx.db.patch('transactions', transactionId, {
		kind: 'startingBalance',
		payeeId: undefined
	});
	await refreshDerivedFields(ctx, transactionId);
}

async function refreshDerivedFields(ctx: MutationCtx, transactionId: Id<'transactions'>) {
	const transaction = await ctx.db.get('transactions', transactionId);
	if (transaction === null) return;
	const lines = transaction.split === true ? await splitLinesOf(ctx, transactionId) : [];
	const bankRows = await bankRowsOf(ctx, transactionId);
	const searchText = [
		await payeeNameOf(ctx, transaction),
		transaction.memo,
		...lines.map((line) => line.memo),
		...bankRows.map((bankRow) => bankRow.bankText)
	]
		.filter((part) => part !== undefined && part !== null && part !== '')
		.join(' ');
	const bankChange = bankRows.some(
		(bankRow) => bankRow.state === 'changed' || bankRow.state === 'removed'
	)
		? (true as const)
		: undefined;
	if (transaction.searchText !== searchText || transaction.bankChange !== bankChange) {
		await ctx.db.patch('transactions', transactionId, { searchText, bankChange });
	}
}

async function putIn(
	ctx: MutationCtx,
	transactionId: Id<'transactions'>,
	fields: TransactionFields,
	lines: readonly SplitLine[]
) {
	await countTransaction(ctx, fields, 1);
	for (const line of lines) {
		const written = { ...line, transactionId, date: fields.date };
		await ctx.db.insert('transactionSplits', written);
		await countTransaction(ctx, lineCounted(fields, written), 1);
	}
}

async function takeOut(ctx: MutationCtx, existing: Doc<'transactions'>) {
	await countTransaction(ctx, existing, -1);
	for (const line of await splitLinesOf(ctx, existing._id)) {
		await countTransaction(ctx, lineCounted(existing, line), -1);
		await ctx.db.delete('transactionSplits', line._id);
	}
}

export async function splitLinesOf(ctx: QueryCtx, transactionId: Id<'transactions'>) {
	return await splitLineRows(ctx, transactionId).take(SPLIT_LINE_LIMIT);
}

export function splitLineRows(ctx: QueryCtx, transactionId: Id<'transactions'>) {
	return ctx.db
		.query('transactionSplits')
		.withIndex('by_transaction', (q) => q.eq('transactionId', transactionId));
}

export async function deleteTransaction(ctx: MutationCtx, existing: Doc<'transactions'>) {
	requireUnlocked(existing, 'to delete it');
	if (existing.transferTransactionId !== undefined) {
		const counterpart = await ctx.db.get('transactions', existing.transferTransactionId);
		if (counterpart !== null) {
			requireUnlocked(counterpart, 'to delete this Transfer', true);
			await deleteOne(ctx, counterpart);
		}
	}
	await deleteOne(ctx, existing);
}

async function deleteOtherSide(ctx: MutationCtx, counterpart: Doc<'transactions'>) {
	requireUnlocked(counterpart, 'to change this Transfer', true);
	await deleteOne(ctx, counterpart);
}

async function deleteOne(ctx: MutationCtx, existing: Doc<'transactions'>) {
	await takeOut(ctx, existing);
	await ctx.db.delete('transactions', existing._id);
	const detached: Id<'imports'>[] = [];
	for await (const bankRow of allBankRowsOf(ctx, existing._id)) detached.push(bankRow._id);
	await keepAsBankMemory(ctx, detached);
}

async function keepAsBankMemory(ctx: MutationCtx, bankRowIds: readonly Id<'imports'>[]) {
	for (const bankRowId of bankRowIds) {
		await ctx.db.patch('imports', bankRowId, { transactionId: undefined, matched: false });
	}
}

export interface WholeTransaction {
	transaction: Doc<'transactions'>;
	lines: readonly Doc<'transactionSplits'>[];
	bankRows: readonly Doc<'imports'>[];
}

export async function removeTransactions(ctx: MutationCtx, history: readonly WholeTransaction[]) {
	const removed = new Set(history.map(({ transaction }) => transaction._id));
	const oneSided = history.some(
		({ transaction: { transferTransactionId } }) =>
			transferTransactionId !== undefined && !removed.has(transferTransactionId)
	);
	if (oneSided) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'conflict',
			field: 'transfer',
			message: 'Both sides of a Transfer must be removed together.'
		});
	}
	await countTransactions(
		ctx,
		history.flatMap(({ transaction, lines }) =>
			transaction.split === true
				? lines.map((line) => lineCounted(transaction, line))
				: [transaction]
		),
		-1
	);
	for (const { transaction, lines, bankRows } of history) {
		for (const line of lines) await ctx.db.delete('transactionSplits', line._id);
		await ctx.db.delete('transactions', transaction._id);
		await keepAsBankMemory(
			ctx,
			bankRows.map(({ _id }) => _id)
		);
	}
}

interface RestoredTransaction {
	transactionId: Id<'transactions'>;
	transaction: WithoutSystemFields<Doc<'transactions'>>;
	lines: readonly SplitLine[];
	bankRows: readonly { bankRowId: Id<'imports'>; matched: boolean }[];
}

export async function restoreTransactions(
	ctx: MutationCtx,
	history: readonly RestoredTransaction[]
) {
	const restored = new Set(history.map(({ transactionId }) => transactionId));
	const oneSided = history.some(
		({ transaction: { transferTransactionId } }) =>
			transferTransactionId !== undefined && !restored.has(transferTransactionId)
	);
	if (oneSided) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'conflict',
			field: 'transfer',
			message: 'Both sides of a Transfer must be restored together.'
		});
	}
	const newIdOf = new Map<Id<'transactions'>, Id<'transactions'>>();
	for (const { transactionId, transaction } of history) {
		const fields: WithoutSystemFields<Doc<'transactions'>> = { ...transaction };
		delete fields.transferTransactionId;
		newIdOf.set(transactionId, await ctx.db.insert('transactions', fields));
	}
	const counted: Counted[] = [];
	for (const { transactionId, transaction, lines, bankRows } of history) {
		const id = newIdOf.get(transactionId);
		if (id === undefined) continue;
		const otherId = transaction.transferTransactionId;
		if (otherId !== undefined) {
			await ctx.db.patch('transactions', id, { transferTransactionId: newIdOf.get(otherId) });
		}
		for (const line of lines) {
			const written = { ...line, transactionId: id, date: transaction.date };
			await ctx.db.insert('transactionSplits', written);
			counted.push(lineCounted(transaction, written));
		}
		counted.push(transaction);
		for (const { bankRowId, matched } of bankRows) {
			await ctx.db.patch('imports', bankRowId, { transactionId: id, matched });
		}
	}
	await countTransactions(ctx, counted, 1);
	for (const id of newIdOf.values()) await refreshDerivedFields(ctx, id);
}

export function allBankRowsOf(ctx: QueryCtx, transactionId: Id<'transactions'>) {
	return ctx.db
		.query('imports')
		.withIndex('by_transactionId_state', (q) => q.eq('transactionId', transactionId));
}

export function bankRowsIn(
	ctx: QueryCtx,
	transactionId: Id<'transactions'>,
	state: Doc<'imports'>['state']
) {
	return ctx.db
		.query('imports')
		.withIndex('by_transactionId_state', (q) =>
			q.eq('transactionId', transactionId).eq('state', state)
		);
}

const BACKING_STATES = ['linked', 'changed'] as const;

export async function hasBankRow(ctx: QueryCtx, transactionId: Id<'transactions'>) {
	for (const state of BACKING_STATES) {
		if ((await bankRowsIn(ctx, transactionId, state).first()) !== null) return true;
	}
	return false;
}

async function bankRowsOf(ctx: QueryCtx, transactionId: Id<'transactions'>) {
	const bankRows: Doc<'imports'>[] = [];
	for await (const bankRow of allBankRowsOf(ctx, transactionId)) bankRows.push(bankRow);
	return bankRows;
}
