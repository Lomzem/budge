import { Option, Schema } from 'effect';

export const PublicErrorCode = Schema.Literals([
	'FORBIDDEN',
	'NOT_FOUND',
	'INVALID_INPUT',
	'BANK_CONNECTION_NEEDS_LOGIN',
	'BANK_UNAVAILABLE',
	'BANK_SYNC_UNAVAILABLE'
]);
export type PublicErrorCode = typeof PublicErrorCode.Type;

export const BANK_ERROR_REASONS = [
	'plaid_reconnect_required',
	'bank_unavailable',
	'bank_login_unreadable',
	'sync_failed'
] as const;
export type BankErrorReason = (typeof BANK_ERROR_REASONS)[number];

export const ErrorReason = Schema.Literals([
	...BANK_ERROR_REASONS,
	'required',
	'invalid_amount',
	'invalid_date',
	'invalid_request',
	'out_of_range',
	'limit_exceeded',
	'duplicate_name',
	'duplicate_entry',
	'split_mismatch',
	'insufficient_funds',
	'same_account_transfer',
	'same_destination',
	'cash_account_required',
	'card_payment_direction',
	'date_before_cutover',
	'date_in_future',
	'earlier_transaction',
	'not_allowed',
	'system_managed',
	'starting_balance_locked',
	'reconciled_locked',
	'not_reconciled',
	'conflict',
	'stale_undo',
	'bank_row_present',
	'bank_login_missing',
	'plaid_unconfigured',
	'forbidden',
	'not_found',
	'unknown'
]);
export type ErrorReason = typeof ErrorReason.Type;

export const ERROR_FIELDS = [
	'account',
	'accounts',
	'amount',
	'assigned',
	'assignments',
	'bankAccount',
	'bankChange',
	'bankConnection',
	'bankConnections',
	'bankRow',
	'bankRows',
	'bankText',
	'budget',
	'categories',
	'category',
	'categoryGroup',
	'categoryGroups',
	'clearedBalance',
	'cutoverDate',
	'cutoverMove',
	'date',
	'deviceDate',
	'dueDay',
	'earlierAssignments',
	'fileRows',
	'history',
	'import',
	'importId',
	'match',
	'month',
	'monthlyTotals',
	'name',
	'otherSide',
	'payee',
	'position',
	'preview',
	'repeatMonths',
	'requestId',
	'splitLines',
	'startingBalance',
	'targets',
	'transaction',
	'transactions',
	'transactionsAfterToday',
	'transfer',
	'transferAccount'
] as const;
export type ErrorField = (typeof ERROR_FIELDS)[number];

const PublicErrorFields = {
	code: PublicErrorCode,
	message: Schema.optionalKey(Schema.String),
	field: Schema.optionalKey(Schema.String),
	meta: Schema.optionalKey(
		Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite]))
	)
};
const PublicError = Schema.Struct({ ...PublicErrorFields, reason: ErrorReason });
export type PublicError = typeof PublicError.Type;

const REASON_OF_CODE: Record<PublicErrorCode, ErrorReason> = {
	FORBIDDEN: 'forbidden',
	NOT_FOUND: 'not_found',
	INVALID_INPUT: 'unknown',
	BANK_CONNECTION_NEEDS_LOGIN: 'plaid_reconnect_required',
	BANK_UNAVAILABLE: 'bank_unavailable',
	BANK_SYNC_UNAVAILABLE: 'plaid_unconfigured'
};

const decodeWireError = Schema.decodeUnknownOption(
	Schema.Struct({ ...PublicErrorFields, reason: Schema.optionalKey(Schema.Unknown) })
);
const decodeReason = Schema.decodeUnknownOption(ErrorReason);

export function readPublicError(error: unknown): PublicError | undefined {
	if (!(error instanceof Error) || !('data' in error)) return undefined;
	const wire = Option.getOrUndefined(decodeWireError(error.data));
	if (wire === undefined) return undefined;
	const reason = Option.getOrElse(decodeReason(wire.reason), () => REASON_OF_CODE[wire.code]);
	return { ...wire, reason };
}
