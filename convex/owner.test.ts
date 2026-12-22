import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { readPublicError } from '../src/lib/shared/domain/errors';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.ts');

const ownerSubject = 'user_owner';
const clerkIssuer = 'https://budge-dev.clerk.accounts.dev';

function sampleArgs(ids: {
	accountId: Id<'accounts'>;
	transactionId: Id<'transactions'>;
	groupId: Id<'categoryGroups'>;
	categoryId: Id<'categories'>;
	importId: Id<'imports'>;
	payeeId: Id<'payees'>;
	connectionId: Id<'bankConnections'>;
	connectionAccountId: Id<'connectionAccounts'>;
	moveId: Id<'cutoverMoves'>;
}) {
	const {
		accountId,
		transactionId,
		groupId,
		categoryId,
		importId,
		payeeId,
		connectionId,
		connectionAccountId,
		moveId
	} = ids;

	const entry = { accountId, date: '2026-08-14', amount: -500, payee: 'Corner Grocer', memo: '' };
	const args: Record<string, Record<string, unknown>> = {
		'owner:whoami': {},
		'export:tables': {},
		'export:page': { table: 'accounts', paginationOpts: { numItems: 10, cursor: null } },
		'settings:get': {},
		'settings:setCutoverDate': { cutoverDate: '2026-08-01' },
		'settings:previewLaterCutover': { cutoverDate: '2026-08-15', today: '2026-08-20' },
		'settings:applyLaterCutover': {
			cutoverDate: '2026-08-15',
			today: '2026-08-20',
			fingerprint: 'synthetic-fingerprint',
			unlockReconciled: false
		},
		'settings:lastMove': {},
		'settings:undoLaterCutover': { moveId },
		'accounts:list': {},
		'accounts:create': { name: 'Wallet', kind: 'cash', startingBalance: 0 },
		'accounts:rename': { accountId, name: 'Wallet' },
		'accounts:reorder': { accountIds: [accountId] },
		'accounts:setStartingBalance': { accountId, startingBalance: 0 },
		'accounts:startingBalance': { accountId },
		'transactions:list': { paginationOpts: { numItems: 10, cursor: null } },
		'transactions:create': entry,
		'transactions:update': { transactionId, ...entry },
		'transactions:categorize': { transactionId, choice: { kind: 'uncategorized' } },
		'transactions:categorizeMany': { transactionIds: [transactionId], categoryId, approve: false },
		'transactions:undoCategorizeMany': {
			categoryId,
			changes: [{ transactionId, previousCategoryId: null, approvedNow: false }]
		},
		'transactions:remove': { transactionId },
		'transactions:setCleared': { transactionId, cleared: true },
		'transactions:unlock': { transactionId },
		'transactions:approve': { transactionId },
		'transactions:approveAll': {},
		'transactions:approveMany': { transactionIds: [transactionId] },
		'transactions:unapprove': { transactionIds: [transactionId] },
		'transactions:unapprovedCount': {},
		'transactions:bankChangeCount': {},
		'reconciliation:clearedBalance': { accountId },
		'reconciliation:reconcile': { accountId, balance: 0, date: '2026-08-14' },
		'transactions:transferCandidates': {
			transferAccountId: accountId,
			date: '2026-08-01',
			amount: 0
		},
		'imports:preview': { accountId, source: 'csv', rows: [] },
		'imports:commit': { accountId, source: 'csv', rows: [] },
		'imports:unmatch': { importId },
		'imports:resolveBankChange': { importId, keep: 'mine' },
		'bankConnections:list': { now: 0 },
		'bankConnections:service': {},
		'bankConnections:connect': {},
		'bankConnections:finishConnect': { publicToken: 'public-token-synthetic' },

		'bankConnections:syncNow': { connectionId },
		'bankConnections:reconnect': { connectionId },
		'bankConnections:syncAfterReconnect': { connectionId },
		'bankConnections:remove': { connectionId },
		'heldAccounts:list': {},
		'heldAccounts:map': { connectionAccountId, accountId },
		'heldAccounts:createAccount': { connectionAccountId, name: 'Savings', kind: 'cash' },
		'heldAccounts:ignore': { connectionAccountId },
		'heldAccounts:stopSyncing': { connectionAccountId },
		'heldAccounts:restore': { connectionAccountId },
		'heldAccounts:suggestStartingBalance': { accountId },
		'heldAccounts:startingBalanceEvidence': { accountId },
		'payees:lastCategory': { name: 'Corner Grocer' },
		'payees:list': {},
		'payees:get': { payeeId },
		'payees:rename': { payeeId, name: 'Corner Market' },
		'categories:list': {},
		'categories:mergePreview': { categoryId },
		'categories:createGroup': { name: 'Bills' },
		'categories:create': { groupId, name: 'Rent' },
		'categories:rename': { categoryId, name: 'Rent' },
		'categories:renameGroup': { groupId, name: 'Bills' },
		'categories:move': { categoryId, groupId, index: 0 },
		'categories:moveGroup': { groupId, index: 0 },
		'categories:setHidden': { categoryId, hidden: true },
		'categories:setGroupHidden': { groupId, hidden: true },
		'categories:remove': { categoryId, destinationId: categoryId },
		'categories:removeGroup': { groupId },
		'categories:setTarget': { categoryId, target: null },
		'budget:applyPlan': {
			month: '2026-08',
			changes: [{ categoryId, amount: 500 }],
			expected: [{ categoryId, assigned: 0 }]
		},
		'budget:fundTargets': { month: '2026-08', groupId },
		'budget:month': { month: '2026-08', today: '2026-08-14' },
		'budget:setAssigned': { month: '2026-08', categoryId, amount: 500 },
		'budget:moveMoney': {
			month: '2026-08',
			fromCategoryId: categoryId,
			toCategoryId: categoryId,
			amount: 500
		},
		'budget:cover': { month: '2026-08', categoryId },
		'budget:assignNeeded': { month: '2026-08', categoryId }
	};
	return args;
}

type Kind = 'query' | 'mutation' | 'action';

async function publicFunctions() {
	const found: { name: string; kind: Kind }[] = [];
	for (const [path, load] of Object.entries(modules)) {
		if (path.startsWith('./_generated/') || path.endsWith('.test.ts')) continue;
		const exports = (await load()) as Record<string, unknown>;
		for (const [exportName, fn] of Object.entries(exports)) {
			if (typeof fn !== 'function' || !('isPublic' in fn)) continue;
			found.push({ name: `${path.slice(2, -3)}:${exportName}`, kind: kindOf(fn) });
		}
	}
	return found;
}

function kindOf(fn: object): Kind {
	if ('isQuery' in fn) return 'query';
	if ('isMutation' in fn) return 'mutation';
	return 'action';
}

type Caller = ReturnType<ReturnType<typeof convexTest>['withIdentity']>;

function callAs(client: Caller, { name, kind }: { name: string; kind: Kind }, args: object) {
	if (kind === 'query') return client.query(makeFunctionReference<'query'>(name), args);
	if (kind === 'mutation') return client.mutation(makeFunctionReference<'mutation'>(name), args);
	return client.action(makeFunctionReference<'action'>(name), args);
}

beforeEach(() => {
	vi.stubEnv('BUDGE_OWNER_SUBJECT', ownerSubject);
	vi.stubEnv('CLERK_JWT_ISSUER_DOMAIN', clerkIssuer);
});

afterEach(() => {
	vi.unstubAllEnvs();
});

async function publicErrorCode(call: Promise<unknown>) {
	const error: unknown = await call.then(
		() => undefined,
		(thrown: unknown) => thrown
	);
	return readPublicError(error)?.code;
}

describe('the owner guard', () => {
	test('lets the owner in', async () => {
		const t = convexTest(schema, modules);
		const owner = t.withIdentity({ subject: ownerSubject, issuer: clerkIssuer });

		expect(await owner.query(api.owner.whoami, {})).toEqual({ subject: ownerSubject });
	});

	test('lets nobody in when the owner is not configured', async () => {
		vi.stubEnv('BUDGE_OWNER_SUBJECT', '');
		const t = convexTest(schema, modules);
		const owner = t.withIdentity({ subject: ownerSubject, issuer: clerkIssuer });

		expect(await publicErrorCode(owner.query(api.owner.whoami, {}))).toBe('FORBIDDEN');
	});

	test('every public function rejects anyone but the owner', async () => {
		const t = convexTest(schema, modules);
		const ids = await t.run(async (ctx) => {
			const accountId = await ctx.db.insert('accounts', {
				name: 'Checking',
				kind: 'cash',
				position: 0
			});
			const transactionId = await ctx.db.insert('transactions', {
				accountId,
				date: '2026-08-01',
				amount: 0,
				cleared: 'uncleared',
				approved: true
			});
			const groupId = await ctx.db.insert('categoryGroups', {
				name: 'Bills',
				position: 0,
				kind: 'normal'
			});
			const categoryId = await ctx.db.insert('categories', {
				groupId,
				name: 'Rent',
				position: 0,
				kind: 'normal'
			});
			const importId = await ctx.db.insert('imports', {
				source: 'csv',
				accountId,
				date: '2026-08-01',
				amount: 0,
				bankText: 'SAMPLE',
				transactionId,
				matched: true,
				state: 'linked'
			});
			const payeeId = await ctx.db.insert('payees', { name: 'Corner Grocer' });
			const connectionId = await ctx.db.insert('bankConnections', {
				name: 'Sample Bank (Sandbox)',
				status: 'ok',
				provider: { kind: 'sandbox' }
			});
			const connectionAccountId = await ctx.db.insert('connectionAccounts', {
				connectionId,
				externalId: 'account-synthetic-savings',
				state: 'held'
			});
			const moveId = await ctx.db.insert('cutoverMoves', {
				from: '2026-07-01',
				to: '2026-08-01',
				fingerprint: 'synthetic-fingerprint',
				state: 'applied',
				startingBalances: [],
				assignments: []
			});
			return {
				accountId,
				transactionId,
				groupId,
				categoryId,
				importId,
				payeeId,
				connectionId,
				connectionAccountId,
				moveId
			};
		});
		const sample = sampleArgs(ids);
		const callers = {
			anonymous: t,
			'another Clerk user': t.withIdentity({ subject: 'user_stranger', issuer: clerkIssuer }),
			"the owner's subject from another issuer": t.withIdentity({
				subject: ownerSubject,
				issuer: 'https://elsewhere.example'
			})
		};
		const functions = await publicFunctions();

		expect(functions.map((fn) => fn.name).sort()).toEqual(Object.keys(sample).sort());
		for (const { name, kind } of functions) {
			const args = sample[name] ?? {};
			for (const [caller, client] of Object.entries(callers)) {
				const call = callAs(client, { name, kind }, args);
				expect(await publicErrorCode(call), `${name} as ${caller}`).toBe('FORBIDDEN');
			}
		}
	});
});
