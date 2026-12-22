import { v, type Infer } from 'convex/values';

import { addDays } from '../../src/lib/shared/domain/date';
import {
	MATCH_WINDOW_DAYS,
	matchBankRows,
	type BankRow,
	type BankSource,
	type MatchCandidate,
	type MatchDecision
} from '../../src/lib/features/imports/domain/matcher';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { requireCents, requireIsoDate } from '../shared/input';
import { importedPayee, ImportedPayees } from '../payees/model';
import { publicError } from '../shared/errors';
import {
	addImportedTransaction,
	allBankRowsOf,
	dropHeldBankRow,
	matchBankRow,
	type ImportedFields
} from '../transactions/ledger';
import { requireCutoverDate } from '../cutover/model';

export const fileSource = v.union(v.literal('qfx'), v.literal('csv'));
export type FileSource = Infer<typeof fileSource>;

export const fileRow = v.object({
	date: v.string(),
	amount: v.number(),
	bankText: v.string(),
	sourceId: v.optional(v.string()),
	pick: v.optional(v.union(v.id('transactions'), v.literal('new')))
});
export type FileRow = Infer<typeof fileRow>;

export const MAX_FILE_ROWS = 250;

const MAX_BANK_TEXT = 500;

export interface IncomingRow extends BankRow {
	merchantName?: string | undefined;
	pick?: Id<'transactions'> | 'new' | undefined;
	heldId?: Id<'imports'> | undefined;
}

export interface ImportPlan<R extends IncomingRow = FileRow> {
	rows: R[];
	decisions: MatchDecision<Id<'transactions'>>[];
	candidates: Map<Id<'transactions'>, Doc<'transactions'>>;
}

export async function planImport(
	ctx: QueryCtx,
	accountId: Id<'accounts'>,
	source: FileSource,
	input: FileRow[]
): Promise<ImportPlan> {
	if ((await ctx.db.get('accounts', accountId)) === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'account' });
	if (input.length > MAX_FILE_ROWS) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'limit_exceeded',
			field: 'fileRows',
			meta: { limit: MAX_FILE_ROWS },
			message: `Import at most ${String(MAX_FILE_ROWS)} rows at a time; download a shorter date range.`
		});
	}
	const cutoverDate = await requireCutoverDate(ctx);
	const rows = input.map((row) => requireFileRow(row, source, cutoverDate));
	return await planBankRows(ctx, accountId, source, rows);
}

export async function planBankRows<R extends IncomingRow>(
	ctx: QueryCtx,
	accountId: Id<'accounts'>,
	source: BankSource,
	rows: R[],
	mappedFeed?: Id<'connectionAccounts'>
): Promise<ImportPlan<R>> {
	if (rows.length === 0) return { rows, decisions: [], candidates: new Map() };

	const dates = rows.map((row) => row.date).sort();
	const first = dates[0] ?? '';
	const last = dates.at(-1) ?? '';

	const knownImportIds = new Set<string>();
	for (const sourceId of new Set(rows.flatMap((row) => row.sourceId ?? []))) {
		const known = await ctx.db
			.query('imports')
			.withIndex('by_account_source_sourceId_date', (q) =>
				q.eq('accountId', accountId).eq('source', source).eq('sourceId', sourceId)
			)
			.first();
		if (known !== null) knownImportIds.add(sourceId);
	}
	const knownRowsWithoutId = rows.some((row) => row.sourceId === undefined)
		? await ctx.db
				.query('imports')
				.withIndex('by_account_source_sourceId_date', (q) =>
					q
						.eq('accountId', accountId)
						.eq('source', source)
						.eq('sourceId', undefined)
						.gte('date', first)
						.lte('date', last)
				)
				.collect()
		: [];

	const candidates = new Map<Id<'transactions'>, Doc<'transactions'>>();
	const matchCandidates: MatchCandidate<Id<'transactions'>>[] = [];
	const nearby = ctx.db
		.query('transactions')
		.withIndex('by_account_date', (q) =>
			q
				.eq('accountId', accountId)
				.gte('date', addDays(first, -MATCH_WINDOW_DAYS))
				.lte('date', addDays(last, MATCH_WINDOW_DAYS))
		);
	for await (const transaction of nearby) {
		if (!rows.some((row) => row.amount === transaction.amount)) continue;
		candidates.set(transaction._id, transaction);
		matchCandidates.push({
			id: transaction._id,
			date: transaction.date,
			amount: transaction.amount,
			cleared: transaction.cleared !== 'uncleared',
			...(await linkedInventory(ctx, transaction._id, mappedFeed))
		});
	}

	const decisions = matchBankRows(source, rows, {
		knownImportIds,
		knownRowsWithoutId,
		candidates: matchCandidates,
		...(mappedFeed === undefined ? {} : { matchImported: true })
	});
	return { rows, decisions, candidates };
}

interface ImportResult {
	transactionIds: Id<'transactions'>[];
	added: number;
	matched: number;
	skipped: number;
}

export async function applyBankRows(
	ctx: MutationCtx,
	accountId: Id<'accounts'>,
	source: BankSource,
	{ rows, decisions }: ImportPlan<IncomingRow>,
	payees: ImportedPayees,
	connectionAccountId?: Id<'connectionAccounts'>
): Promise<ImportResult> {
	const counts: ImportResult = { added: 0, matched: 0, skipped: 0, transactionIds: [] };
	for (const [index, decision] of decisions.entries()) {
		const row = rows[index];
		if (row === undefined) continue;
		const bankRow = {
			source,
			...(row.sourceId === undefined ? {} : { sourceId: row.sourceId }),
			accountId,
			...(connectionAccountId === undefined ? {} : { connectionAccountId }),
			date: row.date,
			amount: row.amount,
			bankText: row.bankText,
			...(row.heldId === undefined ? {} : { heldId: row.heldId })
		};
		if (decision.kind === 'match') {
			await matchBankRow(ctx, decision.transactionId, bankRow);
			counts.transactionIds.push(decision.transactionId);
			counts.matched++;
		} else if (decision.kind === 'skip') {
			if (row.heldId !== undefined) await dropHeldBankRow(ctx, row.heldId);
			counts.skipped++;
		} else {
			const id = await addImportedTransaction(
				ctx,
				await importedFields(ctx, accountId, row, payees),
				bankRow
			);
			counts.transactionIds.push(id);
			counts.added++;
		}
	}
	return counts;
}

export async function importedFields(
	ctx: MutationCtx,
	accountId: Id<'accounts'>,
	row: { date: string; amount: number; bankText: string; merchantName?: string | undefined },
	payees?: ImportedPayees
): Promise<ImportedFields> {
	return {
		accountId,
		date: row.date,
		amount: row.amount,
		...(await importedPayee(ctx, row, payees))
	};
}

export function requireBankRow<R extends BankRow>(row: R, cutoverDate: string): R {
	requireIsoDate(row.date);
	if (row.date < cutoverDate) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'date_before_cutover',
			field: 'date',
			meta: { min: cutoverDate },
			message: 'Budge starts on the cutover date; drop earlier rows.'
		});
	}
	const bankText = row.bankText.replace(/\s+/g, ' ').trim();
	if (bankText === '' || bankText.length > MAX_BANK_TEXT) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'required',
			field: 'bankText',
			message: 'Each row needs a bank description.'
		});
	}
	return { ...row, amount: requireCents(row.amount), bankText };
}

function requireFileRow(input: FileRow, source: FileSource, cutoverDate: string): FileRow {
	const row = requireBankRow(input, cutoverDate);
	const sourceId = row.sourceId?.trim();
	if (source === 'qfx' && (sourceId === undefined || sourceId === '')) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'required',
			field: 'importId',
			message: 'Each QFX row needs its import ID.'
		});
	}
	if (source === 'csv' && sourceId !== undefined) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_allowed',
			field: 'importId',
			message: 'CSV rows have no import ID.'
		});
	}
	return {
		date: row.date,
		amount: row.amount,
		bankText: row.bankText,
		...(sourceId === undefined ? {} : { sourceId }),
		...(row.pick === undefined ? {} : { pick: row.pick })
	};
}

async function linkedInventory(
	ctx: QueryCtx,
	transactionId: Id<'transactions'>,
	mappedFeed: Id<'connectionAccounts'> | undefined
) {
	const linkedSources: BankSource[] = [];
	let linkedFromFeed = false;
	for await (const row of allBankRowsOf(ctx, transactionId)) {
		linkedSources.push(row.source);
		linkedFromFeed ||= row.connectionAccountId === mappedFeed;
	}
	return mappedFeed === undefined ? { linkedSources } : { linkedSources, linkedFromFeed };
}
