import { createHash } from 'node:crypto';

import type { FunctionReturnType } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, assert, beforeEach, vi } from 'vitest';

import { readPublicError } from '../src/lib/shared/domain/errors';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

export const modules = import.meta.glob('./**/*.ts');

export const ownerSubject = 'user_owner';
export const clerkIssuer = 'https://budge-dev.clerk.accounts.dev';

export function useOwnerEnv() {
	beforeEach(() => {
		vi.stubEnv('BUDGE_OWNER_SUBJECT', ownerSubject);
		vi.stubEnv('CLERK_JWT_ISSUER_DOMAIN', clerkIssuer);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});
}

export function newBackend() {
	const t = convexTest(schema, modules);
	return { t, owner: t.withIdentity({ subject: ownerSubject, issuer: clerkIssuer }) };
}

export function reviewedTransfer(
	row: FunctionReturnType<typeof api.transactions.functions.list>['page'][number] | undefined
) {
	assert(row?.transfer);
	return {
		pairRevision: row.transfer.pairRevision,
		transactionId: row.transfer.transactionId,
		accountId: row.transfer.accountId,
		amount: -row.amount,
		editedAccountId: row.accountId,
		date: row.date,
		memo: row.memo ?? ''
	};
}

export async function publicErrorOf(call: Promise<unknown>) {
	const error: unknown = await call.then(
		() => undefined,
		(thrown: unknown) => thrown
	);
	return readPublicError(error);
}

export async function publicErrorCode(call: Promise<unknown>) {
	return (await publicErrorOf(call))?.code;
}

export async function publicErrorMessage(call: Promise<unknown>) {
	return (await publicErrorOf(call))?.message;
}

export type Backend = ReturnType<typeof newBackend>['t'];

export const agentKey = 'agent-key-synthetic-not-real';
export const agentKeyFingerprint = createHash('sha256').update(agentKey).digest('hex');

export function useAgentKey() {
	beforeEach(() => {
		vi.stubEnv('BUDGE_AGENT_KEY_SHA256', agentKeyFingerprint);
	});
	afterEach(() => {
		vi.unstubAllEnvs();
	});
}

export function agentGet(t: Backend, path: string, key: string | null = agentKey) {
	return t.fetch(path, {
		method: 'GET',
		headers: key === null ? {} : { authorization: `Bearer ${key}` }
	});
}

export function agentPostText(
	t: Backend,
	path: string,
	text: string,
	key: string | null = agentKey
) {
	return t.fetch(path, {
		method: 'POST',
		headers: {
			...(key === null ? {} : { authorization: `Bearer ${key}` }),
			'content-type': 'application/json'
		},
		body: text
	});
}

export function agentPost(t: Backend, path: string, body: unknown, key: string | null = agentKey) {
	return agentPostText(t, path, JSON.stringify(body), key);
}

type AccountKind = 'cash' | 'creditCard';

export async function startBudget<
	const Accounts extends Record<string, readonly [AccountKind, number]>,
	const Groups extends Record<string, readonly string[]>
>({
	cutoverDate = '2026-08-01',
	accounts,
	groups
}: { cutoverDate?: string; accounts?: Accounts; groups?: Groups } = {}) {
	const backend = newBackend();
	const { owner } = backend;
	await owner.mutation(api.cutover.functions.setCutoverDate, { cutoverDate });
	const accountIds: Record<string, Id<'accounts'>> = {};
	for (const [name, [kind, startingBalance]] of Object.entries(accounts ?? {})) {
		accountIds[name] = await owner.mutation(api.accounts.functions.create, {
			name,
			kind,
			startingBalance
		});
	}
	const groupIds: Record<string, Id<'categoryGroups'>> = {};
	const categoryIds: Record<string, Id<'categories'>> = {};
	for (const [groupName, categoryNames] of Object.entries(groups ?? {})) {
		const groupId = await owner.mutation(api.categories.functions.createGroup, { name: groupName });
		groupIds[groupName] = groupId;
		for (const name of categoryNames) {
			categoryIds[name] = await owner.mutation(api.categories.functions.create, { groupId, name });
		}
	}
	const { readyToAssignId } = await owner.query(api.categories.functions.list, {});
	assert(readyToAssignId !== null, 'setting the cutover date creates Ready to Assign');
	return {
		...backend,
		accounts: accountIds as Readonly<Record<keyof Accounts, Id<'accounts'>>>,
		groups: groupIds as Readonly<Record<keyof Groups, Id<'categoryGroups'>>>,
		categories: categoryIds as Readonly<Record<Groups[keyof Groups][number], Id<'categories'>>>,
		readyToAssignId
	};
}

export async function makeLegacyStartingBalance(
	t: Backend,
	accountId: Id<'accounts'>,
	splits: readonly { categoryId: Id<'categories'>; amount: number }[] = []
) {
	await t.run(async (ctx) => {
		const startingBalance = await ctx.db
			.query('transactions')
			.withIndex('by_accountId_and_kind', (q) =>
				q.eq('accountId', accountId).eq('kind', 'startingBalance')
			)
			.unique();
		assert(startingBalance !== null, 'expected a starting balance to make legacy');
		const payeeId =
			(
				await ctx.db
					.query('payees')
					.withIndex('by_name', (q) => q.eq('name', 'Starting Balance'))
					.unique()
			)?._id ?? (await ctx.db.insert('payees', { name: 'Starting Balance' }));
		await ctx.db.patch('transactions', startingBalance._id, {
			kind: undefined,
			payeeId,
			...(splits.length === 0 ? {} : { split: true, categoryId: undefined })
		});
		for (const line of splits) {
			await ctx.db.insert('transactionSplits', {
				...line,
				transactionId: startingBalance._id,
				date: startingBalance.date
			});
		}
	});
	await t.mutation(internal.maintenance.migrations.rebuildMonthlyTotals, {});
}
