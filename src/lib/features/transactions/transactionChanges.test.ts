import { expect, test } from 'vitest';

import type { Id } from '$convex/_generated/dataModel';

import {
	balanceFacts,
	deletionChanges,
	replacementChanges,
	signedCents
} from './transactionChanges';

const savings = 'savings' as Id<'accounts'>;
const transfer = {
	accountId: savings,
	accountName: 'Savings',
	transactionId: 'other' as Id<'transactions'>,
	pairRevision: '1'
};

test('deleting a Transfer deletes both sides and gives each balance its money back', () => {
	expect(deletionChanges({ accountName: 'Checking', amount: -5000, transfer })).toEqual([
		{ accountName: 'Checking', amount: -5000, result: 'Delete', balanceChange: 5000 },
		{ accountName: 'Savings', amount: 5000, result: 'Delete', balanceChange: -5000 }
	]);
	expect(deletionChanges({ accountName: 'Checking', amount: -5000, transfer: null })).toHaveLength(
		1
	);
});

test.each([
	{ action: 'deletes' as const, movesTo: undefined, result: 'Delete' },
	{ action: 'moves' as const, movesTo: 'Travel', result: 'Move → Travel' }
])('a replaced Transfer keeps the edited side and $action the other', (replaced) => {
	const other = {
		accountName: 'Savings',
		action: replaced.action,
		balanceChange: -5000,
		expected: {
			pairRevision: '1',
			transactionId: transfer.transactionId,
			accountId: savings,
			amount: 5000,
			editedAccountId: 'checking' as Id<'accounts'>,
			date: '2026-10-01',
			memo: ''
		}
	};
	const kept = { accountName: 'Checking', amount: -5000, balanceChange: 0 };

	expect(
		replacementChanges(kept, other, replaced.movesTo).map(({ amount, result }) => [
			signedCents(amount),
			result
		])
	).toEqual([
		['−$50.00', 'Keep'],
		['+$50.00', replaced.result]
	]);
});

test('each Account shows its balance change once, also when both sides land in one Account', () => {
	const change = { amount: -1000, result: 'Keep' };

	expect(
		balanceFacts([
			{ ...change, accountName: 'Savings', balanceChange: -2000 },
			{ ...change, accountName: 'Savings', balanceChange: -2000 },
			{ ...change, accountName: 'Checking', balanceChange: 0 }
		])
	).toEqual([{ label: 'Savings balance', value: '−$20.00' }]);
});
