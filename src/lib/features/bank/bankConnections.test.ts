import { describe, expect, test } from 'vitest';

import type { Id } from '$convex/_generated/dataModel';
import {
	connectionsForAccount,
	type BankConnection,
	describeReconnect,
	describeSync,
	storedSyncErrorLabel,
	type Report,
	type SyncOutcome
} from './bankConnections.svelte';

type Expected = Omit<Report, 'failed'> & { failed?: true };

describe('describeSync', () => {
	test.each([
		[
			{
				kind: 'synced',
				added: 0,
				matched: 0,
				held: 0,
				updated: 1,
				removed: 2,
				refresh: 'requested'
			},
			{ text: '0 added, 1 updated, 2 removed, bank refresh requested' }
		],
		[
			{ kind: 'synced', added: 1, matched: 0, held: 0, refresh: 'failed' },
			{ text: '1 added, bank refresh failed', failed: true }
		],
		[
			{ kind: 'synced', added: 0, matched: 0, held: 0, hasMore: true },
			{ text: '0 added, more rows available' }
		],
		[{ kind: 'synced', added: 12, matched: 0, held: 0 }, { text: '12 added' }],
		[{ kind: 'synced', added: 1, matched: 0, held: 0 }, { text: '1 added' }],
		[{ kind: 'synced', added: 0, matched: 0, held: 0 }, { text: '0 added' }],
		[{ kind: 'synced', added: 2, matched: 1, held: 0 }, { text: '2 added, 1 matched' }],
		[{ kind: 'synced', added: 0, matched: 3, held: 0 }, { text: '0 added, 3 matched' }],
		[{ kind: 'synced', added: 0, matched: 0, held: 3 }, { text: '0 added, 3 to set up' }],
		[{ kind: 'synced', added: 2, matched: 0, held: 1 }, { text: '2 added, 1 to set up' }],
		[{ kind: 'busy' }, { text: 'Sync already running' }],
		[{ kind: 'noToken' }, { text: 'Bank login: None', failed: true }]
	] satisfies [SyncOutcome, Expected][])('reports %j as %j', (outcome, expected: Expected) => {
		expect(describeSync(outcome)).toEqual({ failed: false, ...expected });
	});
});

test('a stored sync error reads by its reason, and one stored before reasons existed reads as a failed sync', () => {
	const legacy = { at: 0, message: 'The bank said no (ITEM_LOGIN_REQUIRED).' };

	expect(storedSyncErrorLabel(legacy)).toBe('Sync failed');
	expect(storedSyncErrorLabel({ ...legacy, reason: 'bank_unavailable' })).toBe('Bank: Unavailable');
});

describe('describeReconnect', () => {
	test.each([
		[
			{ kind: 'synced', added: 2, matched: 1, held: 0 },
			{ text: 'Reconnected: 2 added, 1 matched' }
		],
		[
			{ kind: 'synced', added: 0, matched: 0, held: 2 },
			{
				text: 'Reconnected: 0 added, 2 to set up'
			}
		],
		[{ kind: 'busy' }, { text: 'Reconnected: Sync already running' }],
		[
			{ kind: 'noToken' },
			{
				text: 'Reconnected: Bank login: None',
				failed: true
			}
		]
	] satisfies [SyncOutcome, Expected][])('reports %j as %j', (outcome, expected: Expected) => {
		expect(describeReconnect(outcome)).toEqual({ failed: false, ...expected });
	});
});

test('account warnings include each matching connection and put repairs before healthy feeds', () => {
	function bank(name: string, account: string): BankConnection {
		return {
			_id: name as Id<'bankConnections'>,
			name,
			bankLogin: true,
			status: 'ok',
			lastError: null,
			lastSyncedAt: null,
			overdue: false,
			consentEndsAt: null,
			ignored: [],
			feeds: [
				{
					connectionAccountId: name as Id<'connectionAccounts'>,
					accountId: account as Id<'accounts'>,
					name: account,
					bankName: null,
					mask: null,
					historyIn: null,
					startingBalanceConfirmed: true
				}
			]
		};
	}
	const connections = connectionsForAccount(
		[
			bank('First', 'Checking'),
			{ ...bank('Other', 'Savings'), overdue: true },
			{ ...bank('Second', 'Checking'), status: 'needsAttention' },
			{ ...bank('Third', 'Checking'), consentEndsAt: Date.UTC(2026, 8, 10, 12) }
		],
		'Checking'
	);
	expect(connections).toMatchObject([
		{ connection: { name: 'Second' }, attention: 'Reconnect required' },
		{ connection: { name: 'Third' } },
		{ connection: { name: 'First' }, attention: null }
	]);
	expect(connections[1]?.attention).toMatch(/^Consent ends /);
});
