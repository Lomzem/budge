import { Option, Schema } from 'effect';

import { ERROR_REASONS, type ErrorReason } from './errorCodes';

export const PublicErrorCode = Schema.Literals([
	'FORBIDDEN',
	'NOT_FOUND',
	'INVALID_INPUT',
	'BANK_CONNECTION_NEEDS_LOGIN',
	'BANK_UNAVAILABLE',
	'BANK_SYNC_UNAVAILABLE'
]);
export type PublicErrorCode = typeof PublicErrorCode.Type;

const Reason = Schema.Literals(ERROR_REASONS);
const PublicErrorFields = {
	code: PublicErrorCode,
	message: Schema.optionalKey(Schema.String),
	field: Schema.optionalKey(Schema.String),
	meta: Schema.optionalKey(
		Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite]))
	)
};
const PublicError = Schema.Struct({ ...PublicErrorFields, reason: Reason });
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
const decodeReason = Schema.decodeUnknownOption(Reason);

export function readPublicError(error: unknown): PublicError | undefined {
	if (!(error instanceof Error) || !('data' in error)) return undefined;
	const wire = Option.getOrUndefined(decodeWireError(error.data));
	if (wire === undefined) return undefined;
	const reason = Option.getOrElse(decodeReason(wire.reason), () => REASON_OF_CODE[wire.code]);
	return { ...wire, reason };
}
