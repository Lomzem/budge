import type { OptimisticLocalStore } from 'convex/browser';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { afterEach, assert, beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { publicError } from '$convex/shared/errors';
import { computeBudget } from './domain/budget';
import { MAX_PLAN_CHANGES } from './domain/budgetPlan';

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

interface Watch {
	readonly args: { readonly month: string; readonly today: string };
	readonly deliver: (view: unknown) => void;
	readonly fail: () => void;
	readonly stop: ReturnType<typeof vi.fn>;
}

const harness = {
	data: undefined as ReturnType<typeof makeView> | undefined,
	isStale: false,
	answered: true,
	calls: [] as MutationCall[],
	watches: [] as Watch[],
	query: vi.fn<() => Promise<unknown>>(),
	handlers: new Map<string, (args: unknown) => Promise<unknown>>()
};

function handle(ref: FunctionReference<'mutation'>, fn: (args: unknown) => Promise<unknown>) {
	harness.handlers.set(getFunctionName(ref), fn);
}

vi.mock('convex-svelte', () => ({
	useConvexClient: () => ({
		query: () => harness.query(),
		onUpdate: (
			_query: unknown,
			args: Watch['args'],
			deliver: Watch['deliver'],
			fail: Watch['fail']
		) => {
			const stop = vi.fn();
			harness.watches.push({ args, deliver, fail, stop });
			return Object.assign(() => void stop(), {
				getCurrentValue: () => (harness.answered ? harness.data : undefined)
			});
		}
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
	options?: { month?: string; today?: string; activityB?: number; targetA?: number }
) {
	const month = options?.month ?? '2026-04';
	const today = options?.today ?? `${month}-15`;
	return computeBudget<Id<'categories'>, Id<'categoryGroups'>, Id<'accounts'>>({
		month,
		today,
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
			{ month, categoryId: catA, amount: assignedA },
			{ month, categoryId: catB, amount: assignedB }
		],
		monthlyTotals: [
			{ month, accountId: acctChecking, bucket: catRta, amount: 100_000, count: 1 },
			...(options?.activityB
				? [
						{
							month,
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

interface PlanArgs {
	month: string;
	changes: { categoryId: Id<'categories'>; amount: number }[];
	expected: { categoryId: Id<'categories'>; assigned: number }[];
}

interface PlanReceipt {
	month: string;
	applied: { categoryId: Id<'categories'>; before: number; after: number }[];
}

function receiptFor(args: PlanArgs): PlanReceipt {
	return {
		month: args.month,
		applied: args.changes.map((c, idx) => ({
			categoryId: c.categoryId,
			before: args.expected[idx]?.assigned ?? 0,
			after: c.amount
		}))
	};
}

function createBudget(view: ReturnType<typeof makeView>) {
	harness.data = view;
	return new BudgetMonth(view.month);
}

describe('BudgetMonth optimistic batch plans and undo/redo', () => {
	beforeEach(() => {
		harness.data = undefined;
		harness.isStale = false;
		harness.calls = [];
		harness.handlers.clear();
		vi.useFakeTimers({ now: new Date(2026, 3, 15, 12) });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	test('applyPlan projects batch changes optimistically before server confirmation and records undo', async () => {
		const pending = deferred<{
			month: string;
			applied: { categoryId: Id<'categories'>; before: number; after: number }[];
		}>();
		handle(api.budget.functions.applyPlan, () => pending.promise);

		const budget = createBudget(makeView(20_000, 10_000));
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

	test('resets applyingPlan, surfaces actionError, and skips undo stack when applyPlan rejects', async () => {
		const pending = deferred<never>();
		handle(api.budget.functions.applyPlan, () => pending.promise);

		const budget = createBudget(makeView(20_000, 10_000));
		const run = budget.applyPlan([{ categoryId: catA, amount: 35_000 }], { label: 'Assign' });
		await Promise.resolve();
		expect(budget.applyingPlan).toBe(true);
		expect(harness.calls[0]?.options?.optimisticUpdate).toBeTypeOf('function');
		expect(harness.data?.readyToAssign.amount).toBe(55_000);

		pending.reject(
			publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'budget',
				message: 'Budget changed since this action was prepared.'
			})
		);
		expect(await run).toBe(false);
		expect(budget.applyingPlan).toBe(false);
		expect(budget.actionError).toBe('Budget: Changed elsewhere');
		expect(budget.canUndo).toBe(false);
		expect(budget.undoNotice).toBeNull();
	});

	test('guards concurrent applyPlan re-entry and stale-month plans', async () => {
		const pending = deferred<{
			month: string;
			applied: { categoryId: Id<'categories'>; before: number; after: number }[];
		}>();
		handle(api.budget.functions.applyPlan, () => pending.promise);

		const budget = createBudget(makeView(20_000, 10_000));
		expect(
			await budget.applyPlan([{ categoryId: catA, amount: 25_000 }], {
				label: 'Stale month',
				month: '2026-03'
			})
		).toBe(false);
		expect(harness.calls).toHaveLength(0);

		const first = budget.applyPlan([{ categoryId: catA, amount: 25_000 }], { label: 'First' });
		await Promise.resolve();
		expect(budget.applyingPlan).toBe(true);

		expect(
			await budget.applyPlan([{ categoryId: catB, amount: 15_000 }], { label: 'Concurrent' })
		).toBe(false);
		expect(harness.calls).toHaveLength(1);

		pending.resolve({
			month: '2026-04',
			applied: [{ categoryId: catA, before: 20_000, after: 25_000 }]
		});
		expect(await first).toBe(true);
		expect(budget.applyingPlan).toBe(false);
	});

	test('undo and redo send expected conflict guards, project optimistically, and update stacks', async () => {
		const answers = [deferred<PlanReceipt>(), deferred<PlanReceipt>(), deferred<PlanReceipt>()];
		const [planned, undone, redone] = answers;
		assert(planned && undone && redone);
		handle(api.budget.functions.applyPlan, () => {
			const answer = answers[harness.calls.length - 1];
			assert(answer, 'Unexpected applyPlan call');
			return answer.promise;
		});

		const budget = createBudget(makeView(20_000, 10_000));
		const planning = budget.applyPlan([{ categoryId: catA, amount: 35_000 }], {
			label: 'Assign Groceries'
		});
		await Promise.resolve();
		harness.data = makeView(35_000, 10_000);
		planned.resolve({
			month: '2026-04',
			applied: [{ categoryId: catA, before: 20_000, after: 35_000 }]
		});
		expect(await planning).toBe(true);
		expect(budget.canUndo).toBe(true);

		const undoing = budget.undo();
		await Promise.resolve();
		expect(harness.calls.at(-1)?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 20_000 }],
			expected: [{ categoryId: catA, assigned: 35_000 }]
		});
		expect(harness.data.groups[0]?.categories[0]?.assigned).toBe(20_000);
		expect(harness.data.readyToAssign.amount).toBe(70_000);
		expect(budget.canRedo).toBe(false);

		harness.data = makeView(20_000, 12_000);
		undone.resolve({
			month: '2026-04',
			applied: [{ categoryId: catA, before: 35_000, after: 20_000 }]
		});
		expect(await undoing).toBe(true);
		expect(budget.canUndo).toBe(false);
		expect(budget.canRedo).toBe(true);
		expect(budget.redoLabel).toBe('Assign Groceries');
		expect(budget.undoNotice).toBeNull();

		const redoing = budget.redo();
		await Promise.resolve();
		expect(harness.calls.at(-1)?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 35_000 }],
			expected: [{ categoryId: catA, assigned: 20_000 }]
		});
		expect(harness.data.groups[0]?.categories[0]?.assigned).toBe(35_000);
		expect(harness.data.readyToAssign.amount).toBe(53_000);
		expect(budget.canUndo).toBe(false);

		harness.data = makeView(35_000, 12_000);
		redone.resolve({
			month: '2026-04',
			applied: [{ categoryId: catA, before: 20_000, after: 35_000 }]
		});
		expect(await redoing).toBe(true);
		expect(budget.canUndo).toBe(true);
		expect(budget.canRedo).toBe(false);
		expect(budget.undoNotice).toEqual({ label: 'Assign Groceries', count: 1 });
	});

	test('auto-discards stale undo on client pre-check or server conflict and clears actionError on next mutation', async () => {
		handle(api.budget.functions.applyPlan, () => {
			harness.data = makeView(35_000, 10_000);
			return Promise.resolve({
				month: '2026-04',
				applied: [{ categoryId: catA, before: 20_000, after: 35_000 }]
			});
		});

		const budget = createBudget(makeView(20_000, 10_000));
		await budget.applyPlan([{ categoryId: catA, amount: 35_000 }], { label: 'Update plan' });

		handle(api.budget.functions.applyPlan, () =>
			Promise.reject(
				publicError({
					code: 'INVALID_INPUT',
					reason: 'conflict',
					field: 'assignments',
					message: 'Assigned amounts changed.'
				})
			)
		);

		expect(await budget.undo()).toBe(false);
		expect(budget.applyingPlan).toBe(false);
		expect(budget.actionError).toBe('Budget: Changed elsewhere, undo cleared');
		expect(budget.canUndo).toBe(false);
		expect(budget.canRedo).toBe(false);

		harness.data = makeView(35_000, 10_000);
		handle(api.budget.functions.setAssigned, () =>
			Promise.resolve({ applied: [{ categoryId: catA, before: 35_000, after: 40_000 }] })
		);
		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 40_000 }, 35_000);
		await vi.waitFor(() => {
			expect(budget.assignment('2026-04', catA).saving).toBe(false);
		});
		expect(budget.actionError).toBe('');
		expect(budget.canUndo).toBe(true);

		harness.data = makeView(45_000, 10_000);
		const callsBeforePrecheck = harness.calls.length;
		expect(await budget.undo()).toBe(false);
		expect(harness.calls).toHaveLength(callsBeforePrecheck);
		expect(budget.actionError).toBe('Budget: Changed elsewhere, undo cleared');
		expect(budget.canUndo).toBe(false);
	});

	test('isolates undo/redo stacks and undoNotice per month', async () => {
		handle(api.budget.functions.applyPlan, (raw) => Promise.resolve(receiptFor(raw as PlanArgs)));

		const budget = createBudget(makeView(20_000, 10_000, { month: '2026-04' }));
		await budget.applyPlan([{ categoryId: catA, amount: 25_000 }], { label: 'April plan' });
		expect(budget.canUndo).toBe(true);
		expect(budget.undoLabel).toBe('April plan');
		expect(budget.undoNotice).toEqual({ label: 'April plan', count: 1 });

		budget.next();
		harness.data = makeView(5_000, 5_000, { month: '2026-05' });
		expect(budget.canUndo).toBe(false);
		expect(budget.undoLabel).toBeNull();
		expect(budget.undoNotice).toBeNull();

		await budget.applyPlan([{ categoryId: catB, amount: 12_000 }], { label: 'May plan' });
		expect(budget.canUndo).toBe(true);
		expect(budget.undoLabel).toBe('May plan');
		expect(budget.undoNotice).toEqual({ label: 'May plan', count: 1 });

		budget.previous();
		harness.data = makeView(25_000, 10_000, { month: '2026-04' });
		expect(budget.canUndo).toBe(true);
		expect(budget.undoLabel).toBe('April plan');
		expect(budget.undoNotice).toBeNull();
	});

	test('moveToReadyToAssign passes expected, expectedAvailable, and optional expectedReadyToAssign guards', async () => {
		handle(api.budget.functions.applyPlan, () =>
			Promise.resolve({
				month: '2026-04',
				applied: [{ categoryId: catA, before: 20_000, after: 12_000 }]
			})
		);

		const budget = createBudget(makeView(20_000, 10_000));

		expect(await budget.moveToReadyToAssign(catA, 8_000, { expectedReadyToAssign: 70_000 })).toBe(
			true
		);
		expect(harness.data?.readyToAssign.amount).toBe(78_000);
		expect(harness.calls[0]?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 12_000 }],
			expected: [{ categoryId: catA, assigned: 20_000 }],
			expectedAvailable: [{ categoryId: catA, available: 20_000 }],
			expectedReadyToAssign: 70_000,
			today: '2026-04-15'
		});
		expect(budget.canUndo).toBe(true);
		expect(budget.undoNotice).toEqual({ label: 'Move to Ready to Assign', count: 1 });
	});

	test('fundTargets projects optimistically and records undo on success', async () => {
		const pending = deferred<{
			added: number;
			applied: { categoryId: Id<'categories'>; before: number; after: number }[];
		}>();
		handle(api.budget.functions.fundTargets, () => pending.promise);

		const budget = createBudget(makeView(10_000, 5_000, { targetA: 25_000 }));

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

		pending.resolve({
			added: 15_000,
			applied: [{ categoryId: catA, before: 10_000, after: 25_000 }]
		});
		expect(await run).toBe(15_000);
		expect(budget.canUndo).toBe(true);
		expect(budget.undoNotice).toEqual({ label: 'Fund Everyday', count: 1 });
	});

	test('single edits record undo quietly from server receipts without replacing undoNotice with a banner', async () => {
		handle(api.budget.functions.setAssigned, () =>
			Promise.resolve({ applied: [{ categoryId: catA, before: 22_000, after: 25_000 }] })
		);
		handle(api.budget.functions.applyPlan, () =>
			Promise.resolve({
				month: '2026-04',
				applied: [{ categoryId: catA, before: 25_000, after: 22_000 }]
			})
		);

		const budget = createBudget(makeView(20_000, 10_000));

		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 25_000 }, 20_000);
		await vi.waitFor(() => {
			expect(budget.assignment('2026-04', catA).saving).toBe(false);
		});
		expect(budget.canUndo).toBe(true);
		expect(budget.undoLabel).toBe('Assign Groceries');
		expect(budget.undoNotice).toBeNull();

		harness.data = makeView(25_000, 10_000);
		expect(await budget.undo()).toBe(true);
		expect(harness.calls.at(-1)?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 22_000 }],
			expected: [{ categoryId: catA, assigned: 25_000 }]
		});
	});

	test('moveMoney projects both Categories on submit and leaves no undo when the server refuses', async () => {
		const pending = deferred<never>();
		handle(api.budget.functions.moveMoney, () => pending.promise);

		const budget = createBudget(makeView(20_000, 10_000));
		const moving = budget.moveMoney(catA, catB, 5_000);
		await Promise.resolve();

		const assigned = () => harness.data?.groups[0]?.categories.map((category) => category.assigned);
		expect(assigned()).toEqual([15_000, 15_000]);
		expect(harness.data?.readyToAssign.amount).toBe(70_000);
		expect(budget.assignment('2026-04', catA).pending).toBe(true);
		expect(budget.assignment('2026-04', catB).pending).toBe(true);

		pending.reject(
			publicError({
				code: 'INVALID_INPUT',
				reason: 'conflict',
				field: 'budget',
				message: 'Budget changed.'
			})
		);
		await expect(moving).rejects.toThrow();
		expect(budget.assignment('2026-04', catA).pending).toBe(false);
		expect(budget.canUndo).toBe(false);
	});

	test('moveMoney and assignNeeded record the server before/after, and assignNeeded undo survives month switches', async () => {
		handle(api.budget.functions.moveMoney, () =>
			Promise.resolve({
				applied: [
					{ categoryId: catA, before: 22_000, after: 17_000 },
					{ categoryId: catB, before: 12_000, after: 17_000 }
				]
			})
		);
		handle(api.budget.functions.applyPlan, (raw) => Promise.resolve(receiptFor(raw as PlanArgs)));

		const budget = createBudget(makeView(20_000, 10_000, { targetA: 30_000, activityB: -15_000 }));
		await budget.moveMoney(catA, catB, 5_000);
		harness.data = makeView(17_000, 17_000, { targetA: 30_000, activityB: -15_000 });
		expect(await budget.undo()).toBe(true);
		expect(harness.calls.at(-1)?.args).toEqual({
			month: '2026-04',
			changes: [
				{ categoryId: catA, amount: 22_000 },
				{ categoryId: catB, amount: 12_000 }
			],
			expected: [
				{ categoryId: catA, assigned: 17_000 },
				{ categoryId: catB, assigned: 17_000 }
			]
		});

		const pendingAssign = deferred<{
			added: number;
			applied: { categoryId: Id<'categories'>; before: number; after: number }[];
		}>();
		handle(api.budget.functions.assignNeeded, () => pendingAssign.promise);
		harness.data = makeView(10_000, 10_000, { targetA: 30_000 });
		const funding = budget.assignNeeded(catA, 'table');
		await Promise.resolve();
		budget.next();
		harness.data = makeView(0, 0, { month: '2026-05' });

		pendingAssign.resolve({
			added: 15_000,
			applied: [{ categoryId: catA, before: 15_000, after: 30_000 }]
		});
		expect(await funding).toBeUndefined();
		expect(budget.canUndo).toBe(false);

		budget.previous();
		harness.data = makeView(30_000, 10_000, { month: '2026-04', targetA: 30_000 });
		expect(budget.canUndo).toBe(true);
		expect(budget.undoLabel).toBe('Assign Groceries');
		expect(await budget.undo()).toBe(true);
		expect(harness.calls.at(-1)?.args).toEqual({
			month: '2026-04',
			changes: [{ categoryId: catA, amount: 15_000 }],
			expected: [{ categoryId: catA, assigned: 30_000 }]
		});
	});

	test('blocks undo and redo while ordinary mutations or assignment saves are pending in the month', async () => {
		const pendingCover = deferred<{
			added: number;
			applied: { categoryId: Id<'categories'>; before: number; after: number }[];
		}>();
		const pendingSave = deferred<{
			applied: { categoryId: Id<'categories'>; before: number; after: number }[];
		}>();
		handle(api.budget.functions.applyPlan, () =>
			Promise.resolve({
				month: '2026-04',
				applied: [{ categoryId: catA, before: 0, after: 10_000 }]
			})
		);
		handle(api.budget.functions.cover, () => pendingCover.promise);
		handle(api.budget.functions.setAssigned, () => pendingSave.promise);

		const budget = createBudget(makeView(0, 0, { activityB: -5_000 }));
		await budget.applyPlan([{ categoryId: catA, amount: 10_000 }], { label: 'Initial' });
		expect(budget.canUndo).toBe(true);

		const covering = budget.cover(catB);
		await Promise.resolve();
		expect(budget.canUndo).toBe(false);
		const callsWhileCovering = harness.calls.length;
		expect(await budget.undo()).toBe(false);
		expect(harness.calls).toHaveLength(callsWhileCovering);

		pendingCover.resolve({
			added: 5_000,
			applied: [{ categoryId: catB, before: 0, after: 5_000 }]
		});
		expect(await covering).toBe(5_000);
		expect(budget.canUndo).toBe(true);
		expect(budget.undoLabel).toBe('Cover overspending');

		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 12_000 }, 10_000);
		await Promise.resolve();
		expect(budget.canUndo).toBe(false);
		expect(await budget.undo()).toBe(false);

		pendingSave.resolve({
			applied: [{ categoryId: catA, before: 10_000, after: 12_000 }]
		});
		await vi.waitFor(() => {
			expect(budget.assignment('2026-04', catA).saving).toBe(false);
		});
		expect(budget.canUndo).toBe(true);
		expect(budget.undoLabel).toBe('Assign Groceries');
	});

	test('refuses applyPlan over MAX_PLAN_CHANGES without sending a mutation', async () => {
		const budget = createBudget(makeView(20_000, 10_000));
		const overLimit = Array.from({ length: MAX_PLAN_CHANGES + 1 }, (_, i) => ({
			categoryId: `cat_${String(i)}` as Id<'categories'>,
			amount: 100
		}));
		expect(await budget.applyPlan(overLimit, { label: 'Too large' })).toBe(false);
		expect(harness.calls).toHaveLength(0);
		expect(budget.actionError).toContain(String(MAX_PLAN_CHANGES));
	});

	test('undo and redo return false without mutating while the query is stale or mismatched', async () => {
		handle(api.budget.functions.applyPlan, (raw) => {
			const args = raw as PlanArgs;
			const nextAssigned = args.changes[0]?.amount ?? 20_000;
			harness.data = makeView(nextAssigned, 10_000, { month: args.month });
			return Promise.resolve(receiptFor(args));
		});

		const budget = createBudget(makeView(20_000, 10_000, { month: '2026-04' }));
		await budget.applyPlan([{ categoryId: catA, amount: 30_000 }], { label: 'First' });
		await budget.applyPlan([{ categoryId: catA, amount: 35_000 }], { label: 'Second' });
		expect(await budget.undo()).toBe(true);
		expect(budget.canUndo).toBe(true);
		expect(budget.canRedo).toBe(true);

		const callsBeforeStale = harness.calls.length;

		harness.isStale = true;
		expect(await budget.undo()).toBe(false);
		expect(await budget.redo()).toBe(false);
		expect(harness.calls).toHaveLength(callsBeforeStale);
		harness.isStale = false;

		budget.next();
		expect(budget.stale).toBe(true);
		expect(await budget.undo()).toBe(false);
		expect(await budget.redo()).toBe(false);
		expect(harness.calls).toHaveLength(callsBeforeStale);

		budget.previous();
		harness.data = undefined;
		expect(await budget.undo()).toBe(false);
		expect(await budget.redo()).toBe(false);
		expect(harness.calls).toHaveLength(callsBeforeStale);
		expect(budget.canUndo).toBe(true);
		expect(budget.canRedo).toBe(true);
	});
});

describe('BudgetMonth arrivals', () => {
	beforeEach(() => {
		harness.data = undefined;
		harness.isStale = false;
		harness.answered = true;
		harness.calls = [];
		harness.watches = [];
		harness.query.mockReset();
		harness.handlers.clear();
		vi.useFakeTimers({ now: new Date(2026, 3, 15, 12) });
		vi.stubGlobal('window', new EventTarget());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	async function arrive(view: ReturnType<typeof makeView>) {
		harness.data = view;
		harness.watches.at(-1)?.deliver(view);
		await Promise.resolve();
	}

	test('a change queued while its month is unavailable is saved once that month arrives', async () => {
		handle(api.budget.functions.setAssigned, () => Promise.resolve({ applied: [] }));
		harness.query.mockRejectedValue(new Error('offline'));
		const pending = deferred<{ applied: [] }>();
		handle(api.budget.functions.moveMoney, () => pending.promise);
		const budget = createBudget(makeView(20_000, 10_000));
		const unmount = budget.mount();
		const moving = budget.moveMoney(catB, catA, 1_000);
		budget.submitAssignment('2026-04', catA, { kind: 'delta', amount: 500 }, 20_000);
		harness.data = undefined;
		pending.resolve({ applied: [] });
		await moving;
		await vi.waitFor(() => {
			expect(harness.query).toHaveBeenCalled();
		});
		await vi.waitFor(() => {
			expect(budget.assignment('2026-04', catA)).toMatchObject({ pending: false });
		});
		expect(budget.assignment('2026-04', catA).queued).toBeDefined();

		await arrive(makeView(21_000, 9_000));
		await vi.waitFor(() => {
			expect(harness.calls.at(-1)?.args).toEqual({
				month: '2026-04',
				categoryId: catA,
				amount: 21_500
			});
		});
		expect(budget.assignment('2026-04', catA).queued).toBeUndefined();
		unmount();
	});

	const savedAmounts = () =>
		harness.calls.flatMap(({ args }) =>
			typeof args === 'object' && args !== null && 'amount' in args && 'categoryId' in args
				? [args.amount]
				: []
		);

	test('a queued relative edit waits for an earlier typed amount to be saved, even after a move is refused', async () => {
		const saving = deferred<{ applied: [] }>();
		const refused = deferred<never>();
		handle(api.budget.functions.setAssigned, () => saving.promise);
		handle(api.budget.functions.moveMoney, () => refused.promise);
		const budget = createBudget(makeView(1_000, 1_000));
		const unmount = budget.mount();

		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 5_000 }, 1_000);
		const moving = budget.moveMoney(catA, catB, 300);
		budget.submitAssignment('2026-04', catA, { kind: 'delta', amount: 200 }, 5_000);
		refused.reject(new Error('refused'));
		await expect(moving).rejects.toThrow('refused');
		expect(savedAmounts()).toEqual([5_000]);
		expect(budget.assignment('2026-04', catA).queued).toEqual({ kind: 'delta', amount: 200 });

		await arrive(makeView(5_000, 1_000));
		saving.resolve({ applied: [] });
		await vi.waitFor(() => {
			expect(savedAmounts()).toEqual([5_000, 5_200]);
		});
		unmount();
	});

	test('a relative edit submitted while a typed amount is saving adds to that amount', async () => {
		const saving = deferred<{ applied: [] }>();
		handle(api.budget.functions.setAssigned, () => saving.promise);
		const budget = createBudget(makeView(1_000, 1_000));
		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 5_000 }, 1_000);
		budget.submitAssignment('2026-04', catA, { kind: 'delta', amount: 200 }, 5_000);
		expect(savedAmounts()).toEqual([5_000]);

		harness.data = makeView(5_000, 1_000);
		saving.resolve({ applied: [] });
		await vi.waitFor(() => {
			expect(savedAmounts()).toEqual([5_000, 5_200]);
		});
	});

	function openRefused() {
		const saving = deferred<never>();
		handle(api.budget.functions.setAssigned, () => saving.promise);
		const budget = createBudget(makeView(1_000, 1_000));
		onTestFinished(budget.mount());
		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 5_000 }, 1_000);
		return {
			budget,
			refuse: async () => {
				saving.reject(new Error('refused'));
				await vi.waitFor(() => {
					expect(budget.assignment('2026-04', catA).saving).toBe(false);
				});
			}
		};
	}

	test('a relative edit queued behind a refused save stays not saved with it, and Retry sends both', async () => {
		const { budget, refuse } = openRefused();
		budget.submitAssignment('2026-04', catA, { kind: 'delta', amount: 200 }, 5_000);
		await refuse();
		await arrive(makeView(1_000, 1_000));
		expect(savedAmounts()).toEqual([5_000]);
		expect(budget.assignment('2026-04', catA)).toEqual({
			amount: 5_200,
			saving: false,
			refused: true,
			pending: false,
			queued: undefined
		});

		budget.retry('2026-04', catA);
		expect(savedAmounts()).toEqual([5_000, 5_200]);
	});

	test('an absolute edit queued behind a refused save is still sent', async () => {
		const { budget, refuse } = openRefused();
		const moving = deferred<{ applied: [] }>();
		handle(api.budget.functions.moveMoney, () => moving.promise);
		const moved = budget.moveMoney(catA, catB, 300);
		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 7_000 }, 5_000);
		await refuse();
		moving.resolve({ applied: [] });
		await moved;
		expect(savedAmounts()).toEqual([5_000, 7_000]);
	});

	test.each(['saved', 'refused'])(
		'a relative edit typed on a refused amount adds to that amount after a pending move is %s',
		async (outcome) => {
			const { budget, refuse } = openRefused();
			await refuse();
			const moving = deferred<{ applied: [] }>();
			handle(api.budget.functions.moveMoney, () => moving.promise);
			const moved = budget.moveMoney(catA, catB, 300).catch(() => undefined);
			budget.submitAssignment('2026-04', catA, { kind: 'delta', amount: 200 }, 5_000);
			if (outcome === 'saved') moving.resolve({ applied: [] });
			else moving.reject(new Error('refused'));
			await moved;
			expect(savedAmounts()).toEqual([5_000, 5_200]);
		}
	);

	test('retrying a refused amount sends it when an earlier typed amount is still saving', async () => {
		const answers = [deferred<{ applied: [] }>(), deferred<never>(), deferred<never>()];
		handle(api.budget.functions.setAssigned, () => {
			const answer = answers[harness.calls.length - 1];
			assert(answer, 'Unexpected setAssigned call');
			return answer.promise;
		});
		const budget = createBudget(makeView(1_000, 1_000));
		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 5_000 }, 1_000);
		budget.submitAssignment('2026-04', catA, { kind: 'set', amount: 1_000 }, 5_000);
		answers[1]?.reject(new Error('refused'));
		await vi.waitFor(() => {
			expect(budget.assignment('2026-04', catA).refused).toBe(true);
		});

		budget.retry('2026-04', catA);
		expect(savedAmounts()).toEqual([5_000, 1_000, 1_000]);
	});

	test('a queued relative edit ignores the old amounts of a reopened month until it reloads', async () => {
		const moved = deferred<{ applied: [] }>();
		const reload = deferred<unknown>();
		handle(api.budget.functions.moveMoney, () => moved.promise);
		handle(api.budget.functions.setAssigned, () => Promise.resolve({ applied: [] }));
		harness.query.mockReturnValue(reload.promise);
		const beforeMove = makeView(1_000, 1_000);
		const budget = createBudget(beforeMove);
		const unmount = budget.mount();
		const moving = budget.moveMoney(catA, catB, 300);
		budget.submitAssignment('2026-04', catA, { kind: 'delta', amount: 200 }, 1_000);

		budget.next();
		budget.previous();
		harness.answered = false;
		harness.data = beforeMove;
		harness.watches[0]?.deliver(beforeMove);
		moved.resolve({ applied: [] });
		await moving;
		await Promise.resolve();
		expect(savedAmounts()).toEqual([]);

		harness.answered = true;
		await arrive(makeView(700, 1_300));
		reload.resolve(harness.data);
		await vi.waitFor(() => {
			expect(savedAmounts()).toEqual([900]);
		});
		unmount();
	});

	test('undo keeps its history when a reopened month still shows old amounts', async () => {
		handle(api.budget.functions.applyPlan, (raw) => Promise.resolve(receiptFor(raw as PlanArgs)));
		const beforePlan = makeView(1_000, 1_000);
		const budget = createBudget(beforePlan);
		const unmount = budget.mount();
		await budget.applyPlan([{ categoryId: catA, amount: 5_000 }], { label: 'Plan' });

		budget.next();
		budget.previous();
		harness.answered = false;
		harness.data = beforePlan;
		expect(await budget.undo()).toBe(false);
		expect(budget.canUndo).toBe(true);
		expect(budget.actionError).toBe('');

		harness.answered = true;
		await arrive(makeView(5_000, 1_000));
		expect(await budget.undo()).toBe(true);
		unmount();
	});

	test('whenSettled waits for the month it names and gives up when that month cannot arrive', async () => {
		const budget = createBudget(makeView(20_000, 10_000));
		const unmount = budget.mount();
		expect(await budget.whenSettled('2026-04')).toBe(true);

		budget.next();
		const may = budget.whenSettled('2026-05');
		await arrive(makeView(20_000, 10_000, { month: '2026-05' }));
		expect(await may).toBe(true);

		budget.next();
		const abandoned = budget.whenSettled('2026-06');
		budget.next();
		expect(await abandoned).toBe(false);

		const refused = budget.whenSettled('2026-07');
		harness.watches.at(-1)?.fail();
		expect(await refused).toBe(false);

		const unmounted = budget.whenSettled('2026-07');
		unmount();
		expect(await unmounted).toBe(false);
	});

	test('listeners hear only arrivals of the shown month, until they stop or the page goes away', async () => {
		const budget = createBudget(makeView(20_000, 10_000));
		const unmount = budget.mount();
		const heard = vi.fn(() => budget.view?.month);
		const stop = budget.onArrival(heard);
		await arrive(makeView(20_000, 10_000));
		expect(heard).toHaveLastReturnedWith('2026-04');

		const april = harness.watches.at(-1);
		budget.next();
		expect(april?.stop).toHaveBeenCalledOnce();
		april?.deliver(makeView(1, 1));
		await Promise.resolve();
		expect(heard).toHaveBeenCalledOnce();

		await arrive(makeView(20_000, 10_000, { month: '2026-05' }));
		expect(heard).toHaveLastReturnedWith('2026-05');
		stop();
		await arrive(makeView(20_000, 10_000, { month: '2026-05' }));
		expect(heard).toHaveBeenCalledTimes(2);

		unmount();
		expect(harness.watches.at(-1)?.stop).toHaveBeenCalledOnce();
	});

	test('a new day watches the month again, and nothing ticks after unmount', () => {
		vi.setSystemTime(new Date(2026, 3, 30, 23, 59, 30));
		const budget = createBudget(makeView(20_000, 10_000));
		const unmount = budget.mount();
		const changed = vi.fn();
		budget.onMonthChange(changed);
		vi.advanceTimersByTime(60_000);
		expect(budget.today).toBe('2026-05-01');
		expect(harness.watches.map(({ args }) => args)).toEqual([
			{ month: '2026-04', today: '2026-04-30' },
			{ month: '2026-04', today: '2026-05-01' }
		]);
		expect(changed).toHaveBeenCalledOnce();

		window.dispatchEvent(new Event('focus'));
		expect(harness.watches).toHaveLength(2);

		unmount();
		vi.setSystemTime(new Date(2026, 4, 2, 12));
		vi.advanceTimersByTime(120_000);
		window.dispatchEvent(new Event('focus'));
		expect(budget.today).toBe('2026-05-01');
	});
});
