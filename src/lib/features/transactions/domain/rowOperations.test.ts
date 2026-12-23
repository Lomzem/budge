import assert from 'node:assert/strict';

import { describe, expect, test } from 'vitest';

import {
	begin,
	bulkPending,
	emptyOperations,
	hasPending,
	laneOf,
	latest,
	locks,
	pendingRows,
	project,
	reconcileOutgoing,
	resolveOutgoing,
	settle,
	updatePhase,
	type CategorizeChange,
	type LaneInput,
	type OperationChange,
	type OperationTarget,
	type OperationId,
	type Operations,
	type OutgoingEntry,
	type SettleOutcome
} from './rowOperations';

const row = {
	id: 'coffee',
	accountId: 'checking',
	approved: false,
	cleared: false,
	date: '2026-12-22',
	amount: -1240,
	payeeName: 'Coffee Shop',
	categoryId: null as string | null,
	categoryName: null as string | null
};

const one = (id: string = row.id): OperationTarget => ({ kind: 'rows', ids: new Set([id]) });
const approve: OperationChange = { kind: 'approve' };
const cleared: OperationChange = { kind: 'cleared', checked: true };

function pick(option: string, phase: CategorizeChange['phase'] = 'category'): CategorizeChange {
	return { kind: 'categorize', option, categoryLabel: option.toUpperCase(), approves: true, phase };
}

function ledger(...started: (readonly [OperationTarget, OperationChange])[]) {
	return started.reduce<{ ops: Operations; ids: readonly OperationId[] }>(
		({ ops, ids }, [target, change]) => {
			const [next, id] = begin(ops, target, change);
			return { ops: next, ids: [...ids, id] };
		},
		{ ops: emptyOperations(), ids: [] }
	);
}

function settled({ ops, ids }: ReturnType<typeof ledger>, at: number, outcome: SettleOutcome) {
	const id = ids[at];
	assert(id !== undefined);
	return settle(ops, id, outcome);
}

describe('project', () => {
	test('shows a single-row approval at once, and leaves other rows alone', () => {
		const { ops } = ledger([one(), approve]);
		const other = { ...row, id: 'rent' };
		expect(project(ops, row)).toEqual({ ...row, approved: true });
		expect(project(ops, other)).toBe(other);
	});

	test('shows a picked Category with its approval, and Uncategorized as no Category', () => {
		const { ops } = ledger([one(), pick('groceries')]);
		expect(project(ops, row)).toEqual({
			...row,
			approved: true,
			categoryId: 'groceries',
			categoryName: 'GROCERIES'
		});
		const saved = { ...row, categoryId: 'gifts', categoryName: 'Gifts' };
		const emptied = ledger([one(), { ...pick(''), approves: false }]).ops;
		expect(project(emptied, saved)).toEqual({ ...row, categoryId: null, categoryName: null });
	});

	test('picking Uncategorized never takes approval away', () => {
		const { ops } = ledger([one(), { ...pick(''), approves: false }]);
		expect(project(ops, { ...row, approved: true }).approved).toBe(true);
	});

	test('combines changes to different fields and applies an edit patch', () => {
		const { ops } = ledger(
			[one(), approve],
			[one(), cleared],
			[one(), { kind: 'edit', patch: { amount: -900, memo: 'Beans' } }]
		);
		expect(project(ops, row)).toEqual({
			...row,
			approved: true,
			cleared: true,
			amount: -900,
			memo: 'Beans'
		});
	});

	test('keeps the saved row while a Transfer is looked up or saved, and while a bulk change is unconfirmed', () => {
		const transfer = ledger([one(), pick('transfer:savings', 'lookup')]);
		expect(project(transfer.ops, row)).toEqual(row);
		const [id = 0] = transfer.ids;
		expect(project(updatePhase(transfer.ops, id, 'transfer'), row)).toEqual(row);
		const bulk: OperationTarget = { kind: 'rows', ids: new Set([row.id, 'rent']) };
		expect(project(ledger([bulk, approve]).ops, row)).toEqual(row);
		expect(project(ledger([{ kind: 'scope', accountId: undefined }, approve]).ops, row)).toEqual(
			row
		);
	});
});

describe('LatestWins', () => {
	test.each(['confirmed', 'refused', 'abandoned'] as const)(
		'an older pick that is %s late never replaces the newer one',
		(outcome) => {
			const picks = ledger([one(), pick('coffee')], [one(), pick('dining')]);
			const after = settled(picks, 0, outcome);
			expect(project(after, row).categoryId).toBe('dining');
			expect(latest(after, row.id, 'category')?.id).toBe(picks.ids[1]);
		}
	);

	test('a newer pick confirmed first still shows while the older one is in flight', () => {
		const picks = ledger([one(), pick('coffee')], [one(), pick('dining')]);
		const newerSaved = { ...picks, ops: settled(picks, 1, 'confirmed') };
		expect(project(newerSaved.ops, row).categoryId).toBe('dining');
		expect(latest(newerSaved.ops, row.id, 'category')?.id).not.toBe(picks.ids[0]);
		expect(hasPending(newerSaved.ops, row.id)).toBe(true);
		const bothSaved = settled(newerSaved, 0, 'confirmed');
		expect(project(bothSaved, row)).toEqual(row);
		expect(hasPending(bothSaved, row.id)).toBe(false);
	});

	test('a newer pick refused brings back the older one still in flight', () => {
		const picks = ledger([one(), pick('coffee')], [one(), pick('dining')]);
		expect(project(settled(picks, 1, 'refused'), row).categoryId).toBe('coffee');
	});

	test('a newer pick abandons a Transfer lookup it overtakes, on that row only', () => {
		const lookups = ledger(
			[one(), pick('transfer:savings', 'lookup')],
			[one('rent'), pick('transfer:savings', 'lookup')],
			[one(), pick('groceries')]
		);
		expect(project(lookups.ops, row).categoryId).toBe('groceries');
		expect(locks(lookups.ops, row)).toBe(false);
		expect(locks(lookups.ops, { ...row, id: 'rent' })).toBe(true);
		const [abandoned = 0] = lookups.ids;
		expect(updatePhase(lookups.ops, abandoned, 'transfer')).toEqual(lookups.ops);
		expect(settled(lookups, 0, 'confirmed')).toEqual(lookups.ops);
	});

	test('an approval and a pick on one row settle independently', () => {
		const both = ledger([one(), approve], [one(), { ...pick('coffee'), approves: false }]);
		expect(project(settled(both, 0, 'refused'), row)).toMatchObject({
			approved: false,
			categoryId: 'coffee'
		});
		expect(project(settled(both, 1, 'refused'), row)).toMatchObject({
			approved: true,
			categoryId: null
		});
	});
});

describe('RefusalRestores', () => {
	test.each([
		['approval', approve],
		['pick', pick('coffee')],
		['Cleared change', cleared]
	])('a refused %s shows the saved row again', (_, change) => {
		const started = ledger([one(), change]);
		expect(project(started.ops, row)).not.toEqual(row);
		const refused = settled(started, 0, 'refused');
		expect(project(refused, row)).toEqual(row);
		expect(hasPending(refused, row.id)).toBe(false);
	});
});

describe('locks', () => {
	test.each([
		['approval', approve],
		['pick', pick('coffee')],
		['Cleared change', cleared]
	])('a single-row %s leaves its row usable', (_, change) => {
		expect(locks(ledger([one(), change]).ops, row)).toBe(false);
	});

	test('a Transfer lookup and save lock their row until settled', () => {
		const lookup = ledger([one(), pick('transfer:savings', 'lookup')]);
		const [id = 0] = lookup.ids;
		const saving = { ...lookup, ops: updatePhase(lookup.ops, id, 'transfer') };
		expect(locks(lookup.ops, row)).toBe(true);
		expect(locks(saving.ops, row)).toBe(true);
		expect(locks(saving.ops, { ...row, id: 'rent' })).toBe(false);
		expect(locks(settled(saving, 0, 'confirmed'), row)).toBe(false);
	});

	test('a bulk change locks each row it names, even when only one is selected', () => {
		const two = ledger([{ kind: 'rows', ids: new Set([row.id, 'rent']) }, approve]);
		expect(locks(two.ops, row)).toBe(true);
		expect(locks(two.ops, { ...row, id: 'gym' })).toBe(false);
		const selected = ledger([{ kind: 'selection', ids: new Set([row.id]) }, pick('coffee')]);
		expect(locks(selected.ops, row)).toBe(true);
		expect(locks(settled(selected, 0, 'refused'), row)).toBe(false);
	});

	test('approving a scope locks only the Unapproved rows of that Account', () => {
		const { ops } = ledger([{ kind: 'scope', accountId: 'checking' }, approve]);
		expect(locks(ops, row)).toBe(true);
		expect(locks(ops, { ...row, approved: true })).toBe(false);
		expect(locks(ops, { ...row, accountId: 'savings' })).toBe(false);
		const everywhere = ledger([{ kind: 'scope', accountId: undefined }, approve]);
		expect(locks(everywhere.ops, { ...row, accountId: 'savings' })).toBe(true);
	});
});

describe('pending work', () => {
	test.each<[string, OperationTarget]>([
		['single-row', one()],
		['bulk', { kind: 'rows', ids: new Set([row.id, 'rent']) }],
		['selection', { kind: 'selection', ids: new Set([row.id]) }],
		['scope', { kind: 'scope', accountId: undefined }]
	])('a %s change is pending on its row until it settles', (_, target) => {
		const started = ledger([target, approve]);
		expect(hasPending(started.ops, row.id)).toBe(true);
		expect(hasPending(settled(started, 0, 'confirmed'), row.id)).toBe(false);
	});

	test('pending rows are the ones with their own unsettled change, not bulk ones', () => {
		const { ops } = ledger(
			[one(), approve],
			[one('rent'), cleared],
			[{ kind: 'selection', ids: new Set(['gym']) }, approve]
		);
		expect(pendingRows(ops)).toEqual(new Set([row.id, 'rent']));
	});

	test('a bulk change is reported by kind until it settles', () => {
		const bulk = ledger([one(), approve], [{ kind: 'scope', accountId: undefined }, approve]);
		expect(bulkPending(bulk.ops, 'approve')).toBe(true);
		expect(bulkPending(bulk.ops, 'categorize')).toBe(false);
		expect(bulkPending(settled(bulk, 1, 'confirmed'), 'approve')).toBe(false);
	});
});

describe('outgoing creates', () => {
	const fingerprint = {
		accountId: 'checking',
		date: '2026-12-22',
		amountCents: -1240,
		payeeName: 'coffee shop ',
		categoryId: null
	};
	const entry = (
		tempId: string,
		known: readonly string[] = [],
		status: OutgoingEntry['status'] = 'saving'
	): OutgoingEntry => ({
		tempId,
		fingerprint,
		knownServerIds: new Set(known),
		serverId: undefined,
		status,
		draft: tempId
	});
	const landed = (id: string) => ({ ...row, id });
	const shown = (outgoing: readonly OutgoingEntry[], ids: readonly string[]) =>
		reconcileOutgoing(outgoing, ids.map(landed)).map(({ tempId }) => tempId);

	test('ListBeforeResolve: the saved row hides its entry before the create resolves, then the entry goes', () => {
		const outgoing = [entry('a', ['old'])];
		expect(shown(outgoing, ['old'])).toEqual(['a']);
		expect(shown(outgoing, ['new', 'old'])).toEqual([]);
		expect(resolveOutgoing(outgoing, 'a', 'new')).toEqual([]);
	});

	test('ResolveBeforeList: a resolved create goes at once, even when no list ever shows its row', () => {
		expect(resolveOutgoing([entry('a')], 'a', 'elsewhere')).toEqual([]);
	});

	test.each([
		['Account', { accountId: 'savings' }],
		['date', { date: '2026-12-21' }],
		['amount', { amount: -1241 }],
		['Payee', { payeeName: 'Bakery' }],
		['Category', { categoryId: 'gifts' }]
	])('a new row with another %s does not hide the entry', (_, difference) => {
		const other = { ...landed('new'), ...difference };
		expect(reconcileOutgoing([entry('a')], [other])).toHaveLength(1);
	});

	test('two identical creates always show as two rows, whichever order the list and the responses arrive in', () => {
		const both = [entry('a'), entry('b')];
		expect(shown(both, [])).toEqual(['a', 'b']);
		expect(shown(both, ['server-a'])).toEqual(['b']);
		expect(shown(both, ['server-b', 'server-a'])).toEqual([]);

		const afterA = resolveOutgoing(both, 'a', 'server-a');
		expect(shown(afterA, [])).toEqual(['b']);
		expect(shown(afterA, ['server-a'])).toEqual(['b']);
		expect(shown(afterA, ['server-b', 'server-a'])).toEqual([]);
		expect(resolveOutgoing(afterA, 'b', 'server-b')).toEqual([]);
	});

	test('a second identical create that already knows the first row pairs with its own, newest row first', () => {
		const both = [entry('a'), entry('b', ['server-a'])];
		expect(shown(both, ['server-b', 'server-a'])).toEqual([]);
		expect(shown(both, ['server-a'])).toEqual(['b']);
	});

	test('a refused create stays for review and does not claim a matching row', () => {
		const outgoing = [entry('a', [], 'refused'), entry('b')];
		expect(shown(outgoing, ['server-b'])).toEqual(['a']);
	});
});

describe('laneOf', () => {
	const plain: LaneInput = {
		split: false,
		transfer: false,
		unlocksReconciled: false,
		expectsUnchanged: false,
		addAnother: false,
		date: '2026-12-22',
		cutoverDate: '2026-12-22'
	};

	test('a plain save on or after the cutover date is instant', () => {
		expect(laneOf(plain)).toBe('instant');
	});

	test.each<[string, Partial<LaneInput>]>([
		['a split', { split: true }],
		['a Transfer', { transfer: true }],
		['a Reconciled unlock', { unlocksReconciled: true }],
		['a save that expects an unchanged row', { expectsUnchanged: true }],
		['Save and add another', { addAnother: true }],
		['a date before the cutover', { date: '2026-12-21' }],
		['a missing date', { date: '' }],
		['an unknown cutover date', { cutoverDate: undefined }]
	])('%s waits for the server', (_, change) => {
		expect(laneOf({ ...plain, ...change })).toBe('guarded');
	});
});
