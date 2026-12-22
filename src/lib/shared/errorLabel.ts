import { formatDate, formatMonth, isIsoDate, isIsoMonth } from './domain/date';
import type { ErrorField, ErrorReason } from './domain/errorCodes';
import { type PublicError, readPublicError } from './domain/errors';
import { formatCents } from './domain/money';

export type ErrorDetail = Pick<PublicError, 'reason' | 'field' | 'meta'>;

const FIELD_LABELS: Record<ErrorField, string> = {
	account: 'Account',
	accounts: 'Accounts',
	amount: 'Amount',
	assigned: 'Assigned',
	assignments: 'Assigned amounts',
	bankAccount: 'Bank Account',
	bankChange: 'Bank change',
	bankConnection: 'Bank Connection',
	bankConnections: 'Bank Connections',
	bankRow: 'Bank Row',
	bankRows: 'Bank Rows',
	bankText: 'Bank Text',
	budget: 'Budget',
	categories: 'Categories',
	category: 'Category',
	categoryGroup: 'Category Group',
	categoryGroups: 'Category Groups',
	clearedBalance: 'Cleared balance',
	cutoverDate: 'Cutover date',
	cutoverMove: 'Cutover change',
	date: 'Date',
	deviceDate: 'Device date',
	dueDay: 'Due day',
	earlierAssignments: 'Earlier Assigned amounts',
	fileRows: 'File rows',
	history: 'History',
	import: 'Import',
	importId: 'Import ID',
	match: 'Match',
	month: 'Month',
	monthlyTotals: 'Monthly totals',
	name: 'Name',
	otherSide: 'Other side',
	payee: 'Payee',
	position: 'Position',
	preview: 'Preview',
	repeatMonths: 'Repeat months',
	requestId: 'Request ID',
	splitLines: 'Split lines',
	startingBalance: 'Starting Balance',
	targets: 'Targets',
	transaction: 'Transaction',
	transactions: 'Transactions',
	transactionsAfterToday: 'Future Transactions',
	transfer: 'Transfer',
	transferAccount: 'Transfer Account'
};

type Meta = NonNullable<ErrorDetail['meta']>;

function isErrorField(field: string): field is ErrorField {
	return Object.hasOwn(FIELD_LABELS, field);
}

function subjectOf({ field }: ErrorDetail, unnamed: string): string {
	return field !== undefined && isErrorField(field) ? FIELD_LABELS[field] : unnamed;
}

function text(value: Meta[string] | undefined): string | undefined {
	if (typeof value !== 'string') return value === undefined ? undefined : String(value);
	if (isIsoDate(value)) return formatDate(value);
	return isIsoMonth(value) ? formatMonth(value) : value;
}

function labelled(subject: string, value: string | undefined): string {
	return value === undefined ? subject : `${subject}: ${value}`;
}

function bounded(meta: Meta, subject: string): string {
	const [least, most, after] = [text(meta.min), text(meta.max), text(meta.after)];
	if (after !== undefined) return `${subject}: after ${after}`;
	if (least !== undefined && most !== undefined) return `${subject}: ${least}–${most}`;
	if (least !== undefined) return `${subject}: from ${least}`;
	return most === undefined ? `Invalid ${subject}` : `${subject}: up to ${most}`;
}

function amountLabel({ aboveCents, atMostCents }: Meta): string {
	if (typeof aboveCents === 'number') return `Invalid amount: above ${formatCents(aboveCents)}`;
	if (typeof atMostCents === 'number') return `Maximum amount: ${formatCents(atMostCents)}`;
	return 'Invalid amount';
}

const LABELS: Record<Exclude<ErrorReason, 'unknown'>, (subject: string, meta: Meta) => string> = {
	required: (subject) => `${subject}: Required`,
	invalid_amount: (_, meta) => amountLabel(meta),
	invalid_date: (subject) => `Invalid ${subject.toLowerCase()}`,
	invalid_request: () => 'Invalid request',
	out_of_range: (subject, meta) => bounded(meta, subject),
	limit_exceeded: (subject, { limit }) => labelled(`${subject} limit`, text(limit)),
	duplicate_name: (_, { name }) => labelled('Duplicate name', text(name)),
	duplicate_entry: (subject) => `Duplicate ${subject}`,
	split_mismatch: () => 'Split total mismatch',
	insufficient_funds: () => 'Insufficient funds',
	same_account_transfer: () => 'Same Account on both sides',
	same_destination: (subject) => `${subject}: Same as source`,
	cash_account_required: () => 'Transfer: Cash Account required',
	card_payment_direction: () => 'Card payment: Cash → Credit',
	date_before_cutover: (subject, meta) => bounded(meta, subject),
	date_in_future: (subject, meta) => bounded(meta, subject),
	earlier_transaction: (_, { date }) => labelled('Earlier Transaction', text(date)),
	not_allowed: (subject) => `${subject}: Not allowed`,
	system_managed: (subject) => `System ${subject}`,
	starting_balance_locked: (subject) => `Starting Balance ${subject}: Locked`,
	reconciled_locked: (subject, { account }) =>
		`${[text(account), subject].filter(Boolean).join(' ')}: Reconciled`,
	not_reconciled: (subject) => `${subject}: Not Reconciled`,
	conflict: (subject) => `${subject}: Changed elsewhere`,
	stale_undo: (subject, { account }) =>
		`Undo unavailable: ${[text(account), subject].filter(Boolean).join(' ')} changed`,
	bank_row_present: () => 'Bank Row: Still present',
	bank_login_missing: () => 'Bank login: None',
	bank_login_unreadable: () => 'Bank login: Unreadable',
	bank_unavailable: () => 'Bank: Unavailable',
	plaid_unconfigured: () => 'Plaid: Unconfigured',
	plaid_reconnect_required: () => 'Status: Reconnect required',
	sync_failed: () => 'Sync failed',
	forbidden: () => 'Access: Denied',
	not_found: (subject) => `${subject}: Not found`
};

export function thrownErrorLabel(thrown: unknown, operation: string): string {
	return errorLabel(readPublicError(thrown), operation);
}

export function errorLabel(error: ErrorDetail | undefined, operation: string): string {
	if (error === undefined || error.reason === 'unknown') return `${operation} failed`;
	return LABELS[error.reason](subjectOf(error, 'Record'), error.meta ?? {});
}
