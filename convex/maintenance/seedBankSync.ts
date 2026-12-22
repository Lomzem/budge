import { v, type Infer } from 'convex/values';

import { addDays, localIsoDate } from '../../src/lib/shared/domain/date';
import type { BankAccountKind } from '../../src/lib/features/bank/domain/plaid';
import type { Doc, Id } from '../_generated/dataModel';
import { env, internalMutation, type MutationCtx } from '../_generated/server';
import {
	applySyncPage,
	flagBankItem,
	recordBankConsent,
	saveBankConnection,
	takeSyncLease
} from '../bank/connections';
import { recordBankAccounts } from '../bank/heldAccounts';
import { publicError } from '../shared/errors';
import type { syncRemoval, syncRow } from '../bank/sync';
import { saveTransaction } from '../transactions/ledger';

const CREDIT_UNION = {
	name: 'Sample Credit Union',
	itemId: 'sample-item-credit-union',
	checking: 'cu-checking'
} as const;

const SAVINGS_BANK = {
	name: 'Sample Savings Bank',
	itemId: 'sample-item-savings-bank'
} as const;

const COMMUNITY_BANK = {
	name: 'Sample Community Bank',
	itemId: 'sample-item-community-bank',
	savings: 'cb-savings'
} as const;

const NOT_A_REAL_TOKEN = 'sample-token-that-never-decrypts';

const RECORDED_BEFORE_KINDS = { externalId: 'cu-legacy', name: 'Savings', mask: '6630' } as const;

const HELD_ACCOUNTS = [
	{ externalId: 'cu-savings', name: 'Sample Savings Plus', mask: '4417', kind: 'cash' },
	{ externalId: 'cu-card', name: 'Sample Rewards Card', mask: '9021', kind: 'creditCard' },
	{ externalId: 'cu-holiday', name: 'Sample Holiday Club', mask: '1180', kind: 'cash' }
] as const;

const DAYS_FROM_NOW_UNTIL_CONSENT_ENDS = 5;
const DAYS_SINCE_SAVINGS_BANK_LAST_SYNCED = 1;
const HOURS_SINCE_COMMUNITY_BANK_LAST_SYNCED = 3;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

type SyncRow = Infer<typeof syncRow>;
type SyncRemoval = Infer<typeof syncRemoval>;
type OwnerEdit = (
	edit: Parameters<typeof saveTransaction>[2]
) => Parameters<typeof saveTransaction>[2];

export const run = internalMutation({
	args: {},
	returns: v.null(),
	handler: async (ctx) => {
		await runSeedBankSync(ctx);
		return null;
	}
});

export async function runSeedBankSync(ctx: MutationCtx) {
	const { checking, savings } = await requireSeededAccounts(ctx);
	const today = localIsoDate(new Date(Date.now()));
	const daysAgo = (days: number) => addDays(today, -days);

	await seedCreditUnion(ctx, checking, daysAgo);
	await seedSavingsBank(ctx);
	await seedCommunityBank(ctx, savings);
}

async function seedCreditUnion(
	ctx: MutationCtx,
	checking: Id<'accounts'>,
	daysAgo: (days: number) => string
) {
	const creditUnion = await saveBankConnection(ctx, {
		name: CREDIT_UNION.name,
		itemId: CREDIT_UNION.itemId,
		encryptedToken: NOT_A_REAL_TOKEN,
		accounts: [{ externalId: CREDIT_UNION.checking, accountId: checking }]
	});
	const checkingRow = (sourceId: string, date: string, amount: number, bankText: string) => ({
		externalAccountId: CREDIT_UNION.checking,
		sourceId,
		date,
		amount,
		bankText
	});
	const heldRow = (
		externalAccountId: string,
		sourceId: string,
		days: number,
		amount: number,
		bankText: string
	) => ({ externalAccountId, sourceId, date: daysAgo(days), amount, bankText });

	await sync(ctx, creditUnion, {
		discover: true,
		rows: [
			checkingRow('pet', daysAgo(6), -18_43, 'SAMPLE PET SUPPLY 0311'),
			checkingRow('garden', daysAgo(6), -42_17, 'SAMPLE GARDEN CENTER 7720'),
			checkingRow('streaming', daysAgo(5), -9_91, 'SAMPLE STREAMING 4410'),
			checkingRow('car-wash', daysAgo(5), -27_36, 'SAMPLE CAR WASH 0904'),
			checkingRow('gym', daysAgo(8), -12_00, 'SAMPLE GYM 5521'),
			heldRow('cu-savings', 'savings-interest', 4, 3_17, 'SAMPLE INTEREST PAID'),
			heldRow('cu-savings', 'savings-deposit', 3, 250_00, 'SAMPLE TRANSFER IN 5512'),
			heldRow('cu-card', 'card-bistro', 4, -36_29, 'SAMPLE BISTRO 0817'),
			heldRow('cu-card', 'card-bookstore', 2, -21_08, 'SAMPLE BOOK NOOK 3306'),
			heldRow('cu-holiday', 'holiday-deposit', 3, 40_00, 'SAMPLE CLUB DEPOSIT'),
			heldRow('cu-unlisted', 'unlisted-fee', 2, -5_00, 'SAMPLE SERVICE FEE'),
			heldRow(RECORDED_BEFORE_KINDS.externalId, 'legacy-dividend', 3, 1_25, 'SAMPLE DIVIDEND 0630')
		],
		recordAccounts: [
			{
				externalId: CREDIT_UNION.checking,
				name: 'Sample Everyday Checking',
				mask: '2208',
				kind: 'cash'
			},
			...HELD_ACCOUNTS
		]
	});

	await nameWithoutKind(ctx, creditUnion, RECORDED_BEFORE_KINDS);

	const edits: [string, OwnerEdit][] = [
		['SAMPLE GARDEN CENTER 7720', (edit) => ({ ...edit, amount: -40_00 })],
		['SAMPLE STREAMING 4410', (edit) => ({ ...edit, memo: 'Shared family plan' })],
		['SAMPLE GYM 5521', (edit) => ({ ...edit, memo: 'Month to month' })]
	];
	const byBankText = await importedTransactionsByBankText(
		ctx,
		checking,
		new Set(edits.map(([bankText]) => bankText))
	);
	for (const [bankText, change] of edits) {
		const transaction = byBankText.get(bankText);
		if (transaction === undefined)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'transaction' });
		await editLikeTheOwner(ctx, checking, transaction, change);
	}

	const lease = await sync(ctx, creditUnion, {
		discover: false,
		modified: [
			checkingRow('pet', daysAgo(6), -19_02, 'SAMPLE PET SUPPLY 0311'),
			checkingRow('garden', daysAgo(6), -44_75, 'SAMPLE GARDEN CENTER 7720')
		],
		removed: [
			{ externalAccountId: CREDIT_UNION.checking, sourceId: 'streaming' },
			{ externalAccountId: CREDIT_UNION.checking, sourceId: 'car-wash' },
			{ externalAccountId: CREDIT_UNION.checking, sourceId: 'gym' }
		]
	});
	await recordBankConsent(ctx, {
		connectionId: creditUnion,
		consentExpiresAt: Date.now() + DAYS_FROM_NOW_UNTIL_CONSENT_ENDS * DAY_MS,
		checkedByLease: lease
	});
}

async function seedSavingsBank(ctx: MutationCtx) {
	const savingsBank = await saveBankConnection(ctx, {
		name: SAVINGS_BANK.name,
		itemId: SAVINGS_BANK.itemId,
		encryptedToken: NOT_A_REAL_TOKEN,
		accounts: []
	});
	await sync(ctx, savingsBank, { discover: false });
	await ctx.db.patch('bankConnections', savingsBank, {
		lastSyncedAt: Date.now() - DAYS_SINCE_SAVINGS_BANK_LAST_SYNCED * DAY_MS
	});
	await flagBankItem(ctx, {
		itemId: SAVINGS_BANK.itemId,
		code: 'ITEM_LOGIN_REQUIRED'
	});
}

async function seedCommunityBank(ctx: MutationCtx, savings: Id<'accounts'>) {
	const communityBank = await saveBankConnection(ctx, {
		name: COMMUNITY_BANK.name,
		itemId: COMMUNITY_BANK.itemId,
		encryptedToken: NOT_A_REAL_TOKEN,
		accounts: [{ externalId: COMMUNITY_BANK.savings, accountId: savings }]
	});
	await sync(ctx, communityBank, {
		discover: true,
		recordAccounts: [
			{
				externalId: COMMUNITY_BANK.savings,
				name: 'Sample Statement Savings',
				mask: '6604',
				kind: 'cash'
			}
		]
	});
	await ctx.db.patch('bankConnections', communityBank, {
		lastSyncedAt: Date.now() - HOURS_SINCE_COMMUNITY_BANK_LAST_SYNCED * HOUR_MS
	});
}

async function requireSeededAccounts(
	ctx: MutationCtx
): Promise<{ checking: Id<'accounts'>; savings: Id<'accounts'> }> {
	if (env.BUDGE_PRODUCTION !== undefined) {
		throw publicError({
			code: 'FORBIDDEN',
			reason: 'forbidden',
			message: 'The seed never runs on production.'
		});
	}
	let checking: Id<'accounts'> | undefined;
	let savings: Id<'accounts'> | undefined;
	for await (const account of ctx.db.query('accounts')) {
		if (account.name === 'Checking') checking = account._id;
		if (account.name === 'Savings') savings = account._id;
	}
	if (checking === undefined || savings === undefined) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			message: 'Run maintenance/seed:run before maintenance/seedBankSync:run.'
		});
	}
	return { checking, savings };
}

async function nameWithoutKind(
	ctx: MutationCtx,
	connectionId: Id<'bankConnections'>,
	account: { externalId: string; name: string; mask: string }
) {
	const held = await ctx.db
		.query('connectionAccounts')
		.withIndex('by_connection_externalId', (q) =>
			q.eq('connectionId', connectionId).eq('externalId', account.externalId)
		)
		.unique();
	if (held?.state !== 'held' || held.kind !== undefined) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			message: `${account.externalId} was not held without a kind.`
		});
	}
	await ctx.db.patch('connectionAccounts', held._id, { name: account.name, mask: account.mask });
}

async function sync(
	ctx: MutationCtx,
	connectionId: Id<'bankConnections'>,
	page: {
		discover: boolean;
		rows?: SyncRow[];
		modified?: SyncRow[];
		removed?: SyncRemoval[];
		recordAccounts?: { externalId: string; name: string; mask: string; kind: BankAccountKind }[];
	}
): Promise<number> {
	const taken = await takeSyncLease(ctx, {
		connectionId,
		resume: false,
		discover: page.discover
	});
	if (taken.kind !== 'taken')
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			message: `The sync was ${taken.kind}.`
		});
	if (page.recordAccounts !== undefined) {
		await recordBankAccounts(ctx, {
			connectionId,
			answersRequestAt: taken.accountsCheckRequestedAt,
			accounts: page.recordAccounts
		});
	}
	const applied = await applySyncPage(ctx, {
		connectionId,
		lease: taken.lease,
		fromCursor: taken.cursor,
		nextCursor: `${taken.cursor ?? 'sample-cursor'}+1`,
		hasMore: false,
		rows: page.rows ?? [],
		modified: page.modified ?? [],
		removed: page.removed ?? [],
		release: true,
		attentionNotices: taken.attentionNotices
	});
	if (applied.kind !== 'applied')
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_request',
			message: 'The sync went stale.'
		});
	return taken.lease;
}

async function editLikeTheOwner(
	ctx: MutationCtx,
	accountId: Id<'accounts'>,
	transaction: Doc<'transactions'>,
	change: OwnerEdit
) {
	const payee =
		transaction.payeeId === undefined ? null : await ctx.db.get('payees', transaction.payeeId);
	await saveTransaction(
		ctx,
		transaction,
		change({
			accountId,
			date: transaction.date,
			amount: transaction.amount,
			payee: payee?.name ?? '',
			categoryId: transaction.categoryId,
			memo: transaction.memo ?? ''
		}),
		{ rememberCategory: false }
	);
}

async function importedTransactionsByBankText(
	ctx: MutationCtx,
	accountId: Id<'accounts'>,
	wanted: ReadonlySet<string>
): Promise<Map<string, Doc<'transactions'>>> {
	const matched = new Map<string, Id<'transactions'>>();
	const rows = ctx.db
		.query('imports')
		.withIndex('by_account_source_sourceId_date', (q) =>
			q.eq('accountId', accountId).eq('source', 'plaid')
		);
	for await (const row of rows) {
		if (!wanted.has(row.bankText) || row.transactionId === undefined) continue;
		if (!matched.has(row.bankText)) matched.set(row.bankText, row.transactionId);
	}
	const result = new Map<string, Doc<'transactions'>>();
	for (const [bankText, transactionId] of matched) {
		const transaction = await ctx.db.get('transactions', transactionId);
		if (transaction !== null) result.set(bankText, transaction);
	}
	return result;
}
