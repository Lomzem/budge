import { describe, expect, test } from 'vitest';

import { ERROR_FIELDS, ErrorReason } from './domain/errors';
import { errorLabel, type ErrorDetail } from './errorLabel';

describe('labelling a refusal', () => {
	test.each([
		[{ reason: 'required', field: 'name' }, 'Name: Required'],
		[{ reason: 'invalid_amount', field: 'amount' }, 'Invalid amount'],
		[{ reason: 'invalid_amount', meta: { aboveCents: 0 } }, 'Invalid amount: above $0.00'],
		[
			{ reason: 'date_before_cutover', field: 'date', meta: { min: '2026-09-01' } },
			'Date: from Sep 1, 2026'
		],
		[{ reason: 'duplicate_name', field: 'name', meta: { name: 'Rent' } }, 'Duplicate name: Rent'],
		[
			{ reason: 'limit_exceeded', field: 'transactions', meta: { limit: 250 } },
			'Transactions limit: 250'
		],
		[{ reason: 'conflict', field: 'transaction' }, 'Transaction: Changed elsewhere'],
		[{ reason: 'not_found', field: 'payee' }, 'Payee: Not found'],
		[{ reason: 'not_found', field: 'fieldFromANewerServer' }, 'Record: Not found'],
		[{ reason: 'plaid_reconnect_required' }, 'Status: Reconnect required'],
		[{ reason: 'plaid_unconfigured' }, 'Plaid: Unconfigured']
	] satisfies [ErrorDetail, string][])('%j reads as %s', (error, label) => {
		expect(errorLabel(error, 'Save')).toBe(label);
	});

	test('a failure without a known reason names the operation', () => {
		expect(errorLabel(undefined, 'Save')).toBe('Save failed');
		expect(errorLabel({ reason: 'unknown', field: 'name' }, 'Save')).toBe('Save failed');
	});

	const details = ErrorReason.literals.flatMap((reason): ErrorDetail[] => [
		{ reason },
		...ERROR_FIELDS.map((field) => ({ reason, field }))
	]);
	const labels = details.map((detail) => errorLabel(detail, 'Save'));

	test('no reason and field produce a sentence or an empty value', () => {
		expect(labels.filter((label) => /undefined|[.!?]$|: *$|^:/.test(label))).toEqual([]);
	});
});
