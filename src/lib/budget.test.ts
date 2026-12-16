import type { OptimisticLocalStore } from 'convex/browser';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { publicError } from '$convex/lib/publicError';
import { computeBudget } from '$lib/domain/budget';

const catA = 'cat_groceries' as Id<'categories'>;
const catB = 'cat_dining' as Id<'categories'>;
const catRta = 'cat_rta' as Id<'categories'>;
const grpNormal = 'grp_everyday' as Id<'categoryGroups'>;
const grpRta = 'grp_rta' as Id<'categoryGroups'>;
const acctChecking = 'acct_checking' as Id<'accounts'>;

interface MutationCall {
	readonly ref: unknown;
	readonly args: unknown;
	readonly options: { optimisticUpdate?: (store: OptimisticLocalStore) => void } | undefined;
}

interface Deferred<T> {
	readonly promise: Promise<T>;
	readonly resolve: (value: T) => void;
	readonly reject: (error: Error) => void;
}

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const harness = {
	data: undefined as ReturnType<typeof makeView> | undefined,
	isStale: false,
	calls: [] as MutationCall[],
	handlers: new Map<string, (args: unknown) => Promise<unknown>>()
};

function handle(ref: FunctionReference<'mutation'>, fn: (args: unknown) => Promise<unknown>) {
	harness.handlers.set(getFunctionName(ref), fn);
}

vi.mock('convex-svelte', () => ({
	useConvexClient: () => ({
		query: vi.fn()
	}),
	useQuery: () => ({
		get data() {
			return harness.data;
		},
		get error() {
			return undefined;
		},
		get isStale() {
			return harness.isStale;
		}
	}),
	useMutation:
		(ref: FunctionReference<'mutation'>) =>
		(args: unknown, options?: { optimisticUpdate?: (store: OptimisticLocalStore) => void }) => {
			harness.calls.push({ ref, args, options });
			if (options?.optimisticUpdate) {
				const store = {
					getQuery: () => harness.data,
					setQuery: (_query: unknown, _args: unknown, next: ReturnType<typeof makeView>) => {
						harness.data = next;
					}
				} as unknown as OptimisticLocalStore;
				options.optimisticUpdate(store);
			}
			const handler = harness.handlers.get(getFunctionName(ref));
			return handler ? handler(args) : Promise.resolve(null);
		}
}));

import { BudgetMonth } from './budget.svelte';

function makeView(
	assignedA: number,
	assignedB: number,
	options?: { activityB?: number; targetA?: number }
) {
	return computeBudget<Id<'categories'>, Id<'categoryGroups'>, Id<'accounts'>>({
		month: '2026-04',
		today: '2026-04-15',
		cutoverDate: '2026-01-01',
		groups: [
			{ id: grpRta, name: 'Ready to Assign', position: 0, kind: 'readyToAssign' },
			{ id: grpNormal, name: 'Everyday', position: 1, kind: 'normal' }
		],
		categories: [
			{ id: catRta, groupId: grpRta, name: 'Ready to Assign', position: 0, kind: 'readyToAssign' },
			{
				id: catA,
				groupId: grpNormal,
				name: 'Groceries',
				position: 0,
				kind: 'normal',
				target:
					options?.targetA === undefined
						? undefined
						: { kind: 'monthly', amount: options.targetA, mode: 'setAside' }
			},
			{ id: catB, groupId: grpNormal, name: 'Dining Out', position: 1, kind: 'normal' }
		],
		assignments: [
			{ month: '2026-04', categoryId: catA, amount: assignedA },
			{ month: '2026-04', categoryId: catB, amount: assignedB }
		],
		monthlyTotals: [
			{ month: '2026-04', accountId: acctChecking, bucket: catRta, amount: 100_000, count: 1 },
			...(options?.activityB
				? [
						{
							month: '2026-04',
							accountId: acctChecking,
							bucket: catB,
							amount: options.activityB,
							count: 1
						}
					]
				: [])
		],
		transactionsAfterToday: []
	});
}

function createBudget(view: ReturnType<typeof makeView>) {
	harness.data = view;
	const instance = new BudgetMonth(() => true, '2026-04');
	instance.today = '2026-04-15';
	return { budget: instance, cleanup: () => undefined };
}

describe('BudgetMonth optimistic batch plans and undo/redo', () => {
	let cleanup: (() => void) | undefined;

	beforeEach(() => {
		harness.data = undefined;
		harness.isStale = false;
		harness.calls = [];
		harness.handlers.clear();
		vi.useFakeTimers();
	});

	afterEach(() => {
		cleanup?.();
		cleanup = undefined;
		vi.useRealTimers();
	});

	test('applyPlan projects batch changes optimistically before server confirmation and records undo', async () => {
		const pending = deferred<{
			month: string;
			applied: { categoryId: Id<'categories'>; before: number; after: number }[];
		}>();
		handle(api.budget.applyPlan, () => pending.promise);

		const created = createBudget(makeView(20_000, 10_000));
		cleanup = created.cleanup;
		const { budget } = created;

		expect(budget.readyToAssign?.amount).toBe(70_000);

		const run = budget.applyPlan(
			[
				{ categoryId: catA, amount: 30_000 },
				{ categoryId: catB, amount: 25_000 }
			],
			{
				label: 'Auto-Assign underfunded',
				expected: [
					{ categoryId: catA, assigned: 20_000 },
					{ categoryId: catB, assigned: 10_000 }
				]
			}
		);
		await Promise.resolve();

		expect(harness.data?.readyToAssign.amount).toBe(45_000);
		expect(harness.data?.readyToAssign.breakdown.assignedThisMonth).toBe(55_000);
		expect(harness.data?.groups[0]?.assigned).toBe(55_000);
		expect(harness.data?.groups[0]?.categories[0]?.assigned).toBe(30_000);
		expect(harness.data?.groups[0]?.categories[1]?.assigned).toBe(25_000);
		expect(budget.canUndo).toBe(false);

		pending.resolve({
			month: '2026-04',
			applied: [
				{ categoryId: catA, before: 20_000, after: 30_000 },
				{ categoryId: catB, before: 10_000, after: 25_000 }
			]
		});
		expect(await run).toBe(true);
		expect(budget.canUndo).toBe(true);
		expect(budget.canRedo).toBe(false);
		expect(budget.undoLabel).toBe('Auto-Assign underfunded');
		expect(budget.undoNotice).toEqual({ label: 'Auto-Assign underfunded', count: 2 });
	});

	test('undo and redo send expected conflict guards, project optimistically, and update stacks', async () => {
		const server = new Map<Id<'categories'>, number>([
			[catA, 20_000],
			[catB, 10_000]
		]);
		handle(api.budget.applyPlan, (raw) => {
			const args = raw as {
				month: string;
				changes: { categoryId: Id<'categories'>; amount: number }[];
			};
			const applied = args.changes.map((c) => {
				const before = server.get(c.categoryId) ?? 0;
				server.set(c.categoryId, c.amount);
				return { categoryId: c.categoryId, before, after: c.amount };
			});
			harness.data = makeView(server.get(catA) ?? 0, server.get(catB) ?? 0);
			return Promise.resolve({ month: args.month, applied });
		});

		const created = createBudget(makeView(20_000, 10_000));
		cleanup = created.cleanup;
		const { budget } = created;

		await budget.applyPlan([{ categoryId: catA, amount: 35_000 }], { label: 'Assign Groceries' });
		expect(harness.data?.readyToAssign.amount).toBe(55_000);
		expect(budget.canUndo).toBe(true);

		expect(await budget.undo()).toBe(true);
		expect(harness.data?.readyToAssign.amount).toBe(70_000);
		expect(budget.canUndo).toBe(false);
		expect(budget.canRedo).toBe(true);
		expect(budget.redoLabel).toBe('Assign Groceries');
		expect(budget.undoNotice).toBeNull();
		expect(harness.calls.at(-1)?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 20_000 }],
			expected: [{ categoryId: catA, assigned: 35_000 }]
		});

		expect(await budget.redo()).toBe(true);
		expect(harness.data?.readyToAssign.amount).toBe(55_000);
		expect(budget.canUndo).toBe(true);
		expect(budget.canRedo).toBe(false);
		expect(budget.undoNotice).toEqual({ label: 'Assign Groceries', count: 1 });
		expect(harness.calls.at(-1)?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 35_000 }],
			expected: [{ categoryId: catA, assigned: 20_000 }]
		});
	});

	test('conflicting undo surfaces actionError and leaves undo/redo stacks intact', async () => {
		handle(api.budget.applyPlan, () =>
			Promise.resolve({
				month: '2026-04',
				applied: [{ categoryId: catA, before: 20_000, after: 35_000 }]
			})
		);

		const created = createBudget(makeView(20_000, 10_000));
		cleanup = created.cleanup;
		const { budget } = created;

		await budget.applyPlan([{ categoryId: catA, amount: 35_000 }], { label: 'Update plan' });

		handle(api.budget.applyPlan, () =>
			Promise.reject(
				publicError('INVALID_INPUT', 'Assigned amounts changed. Review and try again.')
			)
		);

		expect(await budget.undo()).toBe(false);
		expect(budget.actionError).toBe('Assigned amounts changed. Review and try again.');
		expect(budget.canUndo).toBe(true);
		expect(budget.canRedo).toBe(false);

		budget.dismissActionError();
		expect(budget.actionError).toBe('');
	});

	test('moveToReadyToAssign reduces category assignment with expected guard and projects optimistically', async () => {
		handle(api.budget.applyPlan, () =>
			Promise.resolve({
				month: '2026-04',
				applied: [{ categoryId: catA, before: 20_000, after: 12_000 }]
			})
		);

		const created = createBudget(makeView(20_000, 10_000));
		cleanup = created.cleanup;
		const { budget } = created;

		expect(await budget.moveToReadyToAssign(catA, 8_000)).toBe(true);
		expect(harness.data?.readyToAssign.amount).toBe(78_000);
		expect(harness.calls[0]?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 12_000 }],
			expected: [{ categoryId: catA, assigned: 20_000 }]
		});
		expect(budget.canUndo).toBe(true);
		expect(budget.undoNotice).toEqual({ label: 'Move to Ready to Assign', count: 1 });
	});

	test('fundTargets projects optimistically and records undo on success', async () => {
		const pending = deferred<number>();
		handle(api.budget.fundTargets, () => pending.promise);

		const created = createBudget(makeView(10_000, 5_000, { targetA: 25_000 }));
		cleanup = created.cleanup;
		const { budget } = created;

		const run = budget.fundTargets({
			month: '2026-04',
			today: '2026-04-15',
			groupId: grpNormal,
			groupName: 'Everyday',
			targets: [{ categoryId: catA, needed: 15_000 }],
			total: 15_000
		});
		await Promise.resolve();

		expect(harness.data?.groups[0]?.categories[0]?.assigned).toBe(25_000);
		expect(harness.data?.readyToAssign.amount).toBe(70_000);

		pending.resolve(15_000);
		expect(await run).toBe(15_000);
		expect(budget.canUndo).toBe(true);
		expect(budget.undoNotice).toEqual({ label: 'Fund Everyday', count: 1 });
	});

	test('single edits record undo quietly and recordUndo: false skips undo history', async () => {
		handle(api.budget.setAssigned, () => Promise.resolve(null));
		handle(api.budget.applyPlan, () =>
			Promise.resolve({
				month: '2026-04',
				applied: [{ categoryId: catB, before: 10_000, after: 15_000 }]
			})
		);

		const created = createBudget(makeView(20_000, 10_000));
		cleanup = created.cleanup;
		const { budget } = created;

		await budget.setAssigned('2026-04', catA, 25_000);
		expect(budget.canUndo).toBe(true);
		expect(budget.undoNotice).toBeNull();

		await budget.applyPlan([{ categoryId: catB, amount: 15_000 }], {
			label: 'Silent plan',
			recordUndo: false
		});
		expect(budget.undoLabel).toBe('Assign Groceries');
		expect(budget.undoNotice).toBeNull();
	});
});
