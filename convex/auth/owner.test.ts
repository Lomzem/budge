import { convexTest } from 'convex-test';
import { makeFunctionReference } from 'convex/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { readPublicError } from '../../src/lib/shared/domain/errors';
import { api } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import schema from '../schema';
import { modules } from '../test.helper';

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
		'auth/functions:whoami': {},
		'export/functions:tables': {},
		'export/functions:page': { table: 'accounts', paginationOpts: { numItems: 10, cursor: null } },
		'cutover/functions:get': {},
		'cutover/functions:setCutoverDate': { cutoverDate: '2026-08-01' },
		'cutover/functions:previewLaterCutover': { cutoverDate: '2026-08-15', today: '2026-08-20' },
		'cutover/functions:applyLaterCutover': {
			cutoverDate: '2026-08-15',
			today: '2026-08-20',
			fingerprint: 'synthetic-fingerprint',
			unlockReconciled: false
		},
		'cutover/functions:lastMove': {},
		'cutover/functions:undoLaterCutover': { moveId },
		'accounts/functions:list': {},
		'accounts/functions:create': { name: 'Wallet', kind: 'cash', startingBalance: 0 },
		'accounts/functions:rename': { accountId, name: 'Wallet' },
		'accounts/functions:reorder': { accountIds: [accountId] },
		'accounts/functions:setStartingBalance': { accountId, startingBalance: 0 },
		'accounts/functions:startingBalance': { accountId },
		'transactions/functions:list': { paginationOpts: { numItems: 10, cursor: null } },
		'transactions/functions:create': entry,
		'transactions/functions:update': { transactionId, ...entry },
		'transactions/functions:categorize': { transactionId, choice: { kind: 'uncategorized' } },
		'transactions/functions:categorizeMany': {
			transactionIds: [transactionId],
			categoryId,
			approve: false
		},
		'transactions/functions:undoCategorizeMany': {
			categoryId,
			changes: [{ transactionId, previousCategoryId: null, approvedNow: false }]
		},
		'transactions/functions:remove': { transactionId },
		'transactions/functions:setCleared': { transactionId, cleared: true },
		'transactions/functions:unlock': { transactionId },
		'transactions/functions:approve': { transactionId },
		'transactions/functions:approveAll': {},
		'transactions/functions:approveMany': { transactionIds: [transactionId] },
		'transactions/functions:unapprove': { transactionIds: [transactionId] },
		'transactions/functions:unapprovedCount': {},
		'transactions/functions:bankChangeCount': {},
		'accounts/functions:clearedBalance': { accountId },
		'accounts/functions:reconcile': { accountId, balance: 0, date: '2026-08-14' },
		'transactions/functions:transferCandidates': {
			transferAccountId: accountId,
			date: '2026-08-01',
			amount: 0
		},
		'imports/functions:preview': { accountId, source: 'csv', rows: [] },
		'imports/functions:commit': { accountId, source: 'csv', rows: [] },
		'imports/functions:unmatch': { importId },
		'imports/functions:resolveBankChange': { importId, keep: 'mine' },
		'bank/functions:list': { now: 0 },
		'bank/functions:service': {},
		'bank/functions:connect': {},
		'bank/functions:finishConnect': { publicToken: 'public-token-synthetic' },

		'bank/functions:syncNow': { connectionId },
		'bank/functions:reconnect': { connectionId },
		'bank/functions:syncAfterReconnect': { connectionId },
		'bank/functions:remove': { connectionId },
		'bank/functions:listHeldAccounts': {},
		'bank/functions:mapHeldAccount': { connectionAccountId, accountId },
		'bank/functions:createHeldAccount': { connectionAccountId, name: 'Savings', kind: 'cash' },
		'bank/functions:ignoreHeldAccount': { connectionAccountId },
		'bank/functions:stopSyncing': { connectionAccountId },
		'bank/functions:restoreIgnoredAccount': { connectionAccountId },
		'bank/functions:suggestStartingBalance': { accountId },
		'bank/functions:startingBalanceEvidence': { accountId },
		'payees/functions:lastCategory': { name: 'Corner Grocer' },
		'payees/functions:list': {},
		'payees/functions:get': { payeeId },
		'payees/functions:rename': { payeeId, name: 'Corner Market' },
		'categories/functions:list': {},
		'categories/functions:mergePreview': { categoryId },
		'categories/functions:createGroup': { name: 'Bills' },
		'categories/functions:create': { groupId, name: 'Rent' },
		'categories/functions:rename': { categoryId, name: 'Rent' },
		'categories/functions:renameGroup': { groupId, name: 'Bills' },
		'categories/functions:move': { categoryId, groupId, index: 0 },
		'categories/functions:moveGroup': { groupId, index: 0 },
		'categories/functions:setHidden': { categoryId, hidden: true },
		'categories/functions:setGroupHidden': { groupId, hidden: true },
		'categories/functions:remove': { categoryId, destinationId: categoryId },
		'categories/functions:removeGroup': { groupId },
		'categories/functions:setTarget': { categoryId, target: null },
		'budget/functions:applyPlan': {
			month: '2026-08',
			changes: [{ categoryId, amount: 500 }],
			expected: [{ categoryId, assigned: 0 }]
		},
		'budget/functions:fundTargets': { month: '2026-08', groupId },
		'budget/functions:month': { month: '2026-08', today: '2026-08-14' },
		'budget/functions:setAssigned': { month: '2026-08', categoryId, amount: 500 },
		'budget/functions:moveMoney': {
			month: '2026-08',
			fromCategoryId: categoryId,
			toCategoryId: categoryId,
			amount: 500
		},
		'budget/functions:cover': { month: '2026-08', categoryId },
		'budget/functions:assignNeeded': { month: '2026-08', categoryId }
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

		expect(await owner.query(api.auth.functions.whoami, {})).toEqual({ subject: ownerSubject });
	});

	test('lets nobody in when the owner is not configured', async () => {
		vi.stubEnv('BUDGE_OWNER_SUBJECT', '');
		const t = convexTest(schema, modules);
		const owner = t.withIdentity({ subject: ownerSubject, issuer: clerkIssuer });

		expect(await publicErrorCode(owner.query(api.auth.functions.whoami, {}))).toBe('FORBIDDEN');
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
