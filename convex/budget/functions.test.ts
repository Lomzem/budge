import { assert, describe, expect, test, vi } from 'vitest';

import { api } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { publicErrorCode, startBudget, useOwnerEnv } from '../test.helper';

useOwnerEnv();

function assignmentsIn(ctx: QueryCtx, month: string) {
	return ctx.db
		.query('assignments')
		.withIndex('by_month_category', (q) => q.eq('month', month))
		.collect();
}

async function budgetWithCategories() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 300_000] },
		groups: { Everyday: ['Groceries', 'Rent'] }
	});
	const { owner, readyToAssignId } = backend;
	const { Checking: checking } = backend.accounts;
	const { Everyday: everyday } = backend.groups;
	const { Groceries: groceries, Rent: rent } = backend.categories;

	const spend = (date: string, amount: number, categoryId?: Id<'categories'>) =>
		owner.mutation(api.transactions.functions.create, {
			accountId: checking,
			date,
			amount,
			payee: 'Corner Grocer',
			...(categoryId === undefined ? {} : { categoryId }),
			memo: ''
		});
	const assign = (month: string, categoryId: Id<'categories'>, amount: number) =>
		owner.mutation(api.budget.functions.setAssigned, { month, categoryId, amount });
	const view = (month: string, today = '2026-10-15') =>
		owner.query(api.budget.functions.month, { month, today });
	return { ...backend, checking, everyday, groceries, rent, readyToAssignId, spend, assign, view };
}

describe('the budget query', () => {
	test('follows Transactions and Assigned edits across past and future months', async () => {
		const b = await budgetWithCategories();
		await b.assign('2026-08', b.groceries, 40_000);
		await b.assign('2026-08', b.rent, 150_000);
		await b.spend('2026-08-01', -150_000, b.rent);
		await b.spend('2026-08-10', -35_000, b.groceries);
		await b.spend('2026-09-12', -20_000, b.groceries);
		await b.assign('2026-10', b.groceries, 30_000);
		await b.spend('2026-10-05', 2_000, b.groceries);
		const decembersRent = 150_000;
		await b.assign('2026-12', b.rent, decembersRent);
		const payday = '2026-10-31';
		await b.spend(payday, 230_000, b.readyToAssignId);
		const uncategorizedId = await b.spend('2026-10-12', -4_000);
		await b.spend('2026-10-20', 10_000);
		const fixedPastMonthAssigned = 45_000;
		await b.assign('2026-08', b.groceries, fixedPastMonthAssigned);

		expect(await b.view('2026-10')).toEqual({
			month: '2026-10',
			firstMonth: '2026-08',
			readyToAssign: {
				amount: -79_000,
				uncategorized: -4_000,
				breakdown: {
					income: 530_000,
					uncategorized: 6_000,
					assignedThisMonth: 30_000,
					assignedOtherMonths: 345_000,
					futureIncomeExcluded: 240_000
				}
			},
			uncategorizedCount: 2,
			groups: [
				{
					id: b.everyday,
					name: 'Everyday',
					kind: 'normal',
					assigned: 30_000,
					activity: 2_000,
					available: 22_000,
					categories: [
						{
							id: b.groceries,
							name: 'Groceries',
							priorAvailable: -10_000,
							assigned: 30_000,
							activity: 2_000,
							available: 22_000,
							status: 'funded',
							target: null,
							payment: null,
							history: {
								lastMonthAssigned: 0,
								lastMonthSpent: 20_000,
								avgAssigned: 22_500,
								avgSpent: 27_500,
								overfunded: 0
							}
						},
						{
							id: b.rent,
							name: 'Rent',
							priorAvailable: 0,
							assigned: 0,
							activity: 0,
							available: 0,
							status: 'empty',
							target: null,
							payment: null,
							history: {
								lastMonthAssigned: 0,
								lastMonthSpent: 0,
								avgAssigned: 75_000,
								avgSpent: 75_000,
								overfunded: 0
							}
						}
					]
				}
			],
			hidden: [],
			overspent: [],
			upcoming: []
		});
		expect((await b.view('2026-09')).overspent).toEqual([
			{ id: b.groceries, name: 'Groceries', available: -10_000 }
		]);

		const onPaydayWithThePaycheckAndUncategorizedInflow = await b.view('2026-12', payday);
		expect(onPaydayWithThePaycheckAndUncategorizedInflow.readyToAssign).toMatchObject({
			amount: 161_000,
			uncategorized: 6_000
		});

		await b.owner.mutation(api.transactions.functions.update, {
			transactionId: uncategorizedId,
			accountId: b.checking,
			date: '2026-10-12',
			amount: -4_000,
			payee: 'Corner Grocer',
			categoryId: b.groceries,
			memo: ''
		});
		const afterCategorizing = await b.view('2026-12', payday);
		expect(afterCategorizing.readyToAssign).toMatchObject({
			amount: 165_000,
			uncategorized: 10_000
		});
		expect(afterCategorizing.uncategorizedCount).toBe(1);
		expect(afterCategorizing.groups[0]?.categories.map((c) => c.available)).toEqual([
			18_000, 150_000
		]);
	});

	test('setting Assigned to 0 removes the row', async () => {
		const b = await budgetWithCategories();
		await b.assign('2026-10', b.groceries, 5_000);
		await b.assign('2026-10', b.groceries, 0);

		expect(await b.t.run((ctx) => ctx.db.query('assignments').collect())).toEqual([]);
		expect((await b.view('2026-10')).readyToAssign.amount).toBe(300_000);
	});

	test.each([
		['Ready to Assign', { month: '2026-10' }, 'readyToAssign'],
		['a month before the cutover month', { month: '2026-07' }, 'groceries'],
		['a month that is not YYYY-MM', { month: '2026-10-01' }, 'groceries'],
		['a fractional amount', { month: '2026-10', amount: 10.5 }, 'groceries']
	] as const)('Assigned refuses %s', async (_, change, target) => {
		const b = await budgetWithCategories();
		const categoryId = target === 'readyToAssign' ? b.readyToAssignId : b.groceries;

		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.setAssigned, { categoryId, amount: 5_000, ...change })
			)
		).toBe('INVALID_INPUT');
	});
});

describe('moving money', () => {
	test('shifts Available between two Categories and leaves Ready to Assign unchanged', async () => {
		const b = await budgetWithCategories();
		await b.assign('2026-10', b.groceries, 40_000);
		await b.spend('2026-10-03', -35_000, b.groceries);
		const before = await b.view('2026-10');

		const moved = await b.owner.mutation(api.budget.functions.moveMoney, {
			month: '2026-10',
			fromCategoryId: b.groceries,
			toCategoryId: b.rent,
			amount: 10_000
		});

		expect(moved).toEqual({
			applied: [
				{ categoryId: b.groceries, before: 40_000, after: 30_000 },
				{ categoryId: b.rent, before: 0, after: 10_000 }
			]
		});
		const after = await b.view('2026-10');
		expect(after.readyToAssign).toEqual(before.readyToAssign);
		expect(after.groups[0]?.categories).toMatchObject([
			{ name: 'Groceries', assigned: 30_000, available: -5_000 },
			{ name: 'Rent', assigned: 10_000, available: 10_000 }
		]);
	});

	interface Move {
		fromCategoryId: Id<'categories'>;
		toCategoryId: Id<'categories'>;
	}
	test.each([
		['to the same Category', (m: Move) => ({ toCategoryId: m.fromCategoryId })],
		['to Ready to Assign', (_: Move, rta: Id<'categories'>) => ({ toCategoryId: rta })],
		['from Ready to Assign', (_: Move, rta: Id<'categories'>) => ({ fromCategoryId: rta })],
		['of a zero amount', () => ({ amount: 0 })],
		['of a negative amount', () => ({ amount: -1_000 })],
		['before the cutover month', () => ({ month: '2026-07' })]
	])('refuses a move %s', async (_, change) => {
		const b = await budgetWithCategories();
		const move = { fromCategoryId: b.groceries, toCategoryId: b.rent };

		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.moveMoney, {
					month: '2026-10',
					amount: 1_000,
					...move,
					...change(move, b.readyToAssignId)
				})
			)
		).toBe('INVALID_INPUT');
	});
});

describe('Cover', () => {
	test('assigns exactly what brings Available back to zero, taken from Ready to Assign', async () => {
		const b = await budgetWithCategories();
		const septembersOverspendingCarriedIntoOctober = -20_000;
		await b.spend('2026-09-20', septembersOverspendingCarriedIntoOctober, b.groceries);
		await b.assign('2026-10', b.groceries, 5_000);
		await b.spend('2026-10-03', -2_000, b.groceries);
		const before = await b.view('2026-10');

		const covered = await b.owner.mutation(api.budget.functions.cover, {
			month: '2026-10',
			categoryId: b.groceries
		});

		const after = await b.view('2026-10');
		expect(covered).toEqual({
			added: 17_000,
			applied: [{ categoryId: b.groceries, before: 5_000, after: 22_000 }]
		});
		expect(after.groups[0]?.categories[0]).toMatchObject({
			name: 'Groceries',
			assigned: 22_000,
			available: 0,
			status: 'empty'
		});
		expect(after.readyToAssign.amount).toBe(before.readyToAssign.amount - 17_000);
		expect(after.overspent).toEqual([]);
	});

	test('changes nothing once a Category is no longer overspent', async () => {
		const b = await budgetWithCategories();
		await b.assign('2026-10', b.groceries, 5_000);
		const before = await b.view('2026-10');

		expect(
			await b.owner.mutation(api.budget.functions.cover, {
				month: '2026-10',
				categoryId: b.groceries
			})
		).toEqual({ added: 0, applied: [] });
		expect(await b.view('2026-10')).toEqual(before);
	});

	test('refuses Ready to Assign', async () => {
		const b = await budgetWithCategories();

		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.cover, {
					month: '2026-10',
					categoryId: b.readyToAssignId
				})
			)
		).toBe('INVALID_INPUT');
	});
});

describe('Targets', () => {
	test('group funding rechecks the preview and cash before funding all visible targets together', async () => {
		const b = await budgetWithCategories();
		const month = '2026-10';
		const target = (categoryId: Id<'categories'>, amount: number) =>
			b.owner.mutation(api.categories.functions.setTarget, {
				categoryId,
				target: { kind: 'monthly', mode: 'setAside', amount }
			});
		await target(b.groceries, 50000);
		await target(b.rent, 300000);
		await b.assign(month, b.groceries, 10000);
		const fund = (
			expectedTotalCents: number,
			expectedTargets?: { categoryId: Id<'categories'>; needed: number }[]
		) =>
			b.owner.mutation(api.budget.functions.fundTargets, {
				month,
				groupId: b.everyday,
				expectedTotalCents,
				...(expectedTargets === undefined ? {} : { expectedTargets })
			});
		expect(await publicErrorCode(fund(340000))).toBe('INVALID_INPUT');
		await target(b.rent, 100000);
		expect(await publicErrorCode(fund(340000))).toBe('INVALID_INPUT');
		expect((await b.view(month)).readyToAssign.amount).toBe(290000);
		const hidden = await b.owner.mutation(api.categories.functions.create, {
			groupId: b.everyday,
			name: 'Hidden'
		});
		await target(hidden, 50000);
		await b.owner.mutation(api.categories.functions.setHidden, {
			categoryId: hidden,
			hidden: true
		});
		const rent = { categoryId: b.rent, needed: 100_000 };
		const groceries = { categoryId: b.groceries, needed: 40_000 };
		expect(
			await publicErrorCode(
				fund(140_000, [
					{ ...groceries, needed: 50_000 },
					{ ...rent, needed: 90_000 }
				])
			)
		).toBe('INVALID_INPUT');
		expect(await publicErrorCode(fund(140_000, [{ ...groceries, categoryId: hidden }, rent]))).toBe(
			'INVALID_INPUT'
		);
		expect((await b.view(month)).groups[0]?.categories).toMatchObject([
			{ assigned: 10_000 },
			{ assigned: 0 }
		]);
		expect(await fund(140_000, [rent, groceries])).toEqual({
			added: 140_000,
			applied: [
				{ categoryId: b.groceries, before: 10_000, after: 50_000 },
				{ categoryId: b.rent, before: 0, after: 100_000 }
			]
		});
		expect(
			await b.owner.mutation(api.budget.functions.fundTargets, { month, groupId: b.everyday })
		).toEqual({
			added: 0,
			applied: []
		});
		expect(await b.view(month)).toMatchObject({
			readyToAssign: { amount: 150000 },
			groups: [{ categories: [{ assigned: 50000 }, { assigned: 100000 }] }],
			hidden: [{ assigned: 0 }]
		});
	});

	test('group funding excludes tomorrow’s income on the preview’s local date', async ({
		onTestFinished
	}) => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-10-16T01:00:00Z'));
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const b = await budgetWithCategories();
		await b.spend('2026-10-16', 50_000, b.readyToAssignId);
		await b.owner.mutation(api.categories.functions.setTarget, {
			categoryId: b.rent,
			target: { kind: 'byDate', amount: 350_000, firstDate: '2026-09-03' }
		});
		const month = '2026-10';
		const fund = (today: string) =>
			b.owner.mutation(api.budget.functions.fundTargets, {
				month,
				groupId: b.everyday,
				today,
				expectedTotalCents: 350_000
			});
		expect(await publicErrorCode(fund('2026-10-15'))).toBe('INVALID_INPUT');
		expect((await b.view(month)).upcoming).toMatchObject([
			{ id: b.rent, overdue: true, dueDate: '2026-09-03' }
		]);
		expect(await fund('2026-10-16')).toEqual({
			added: 350_000,
			applied: [{ categoryId: b.rent, before: 0, after: 350_000 }]
		});
		expect((await b.view(month, '2026-10-16')).upcoming).toEqual([]);
	});

	test('refuses an over-limit group without funding the first 100 targets', async () => {
		const b = await budgetWithCategories();
		const month = '2026-10';
		await b.t.run(async (ctx) => {
			for (let i = 0; i < 101; i++) {
				await ctx.db.insert('categories', {
					name: 'Target ' + String(i),
					position: i + 2,
					groupId: b.everyday,
					kind: 'normal',
					target: { kind: 'monthly', mode: 'setAside', amount: 100 }
				});
			}
		});
		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.fundTargets, { month, groupId: b.everyday })
			)
		).toBe('INVALID_INPUT');
		expect((await b.view(month)).readyToAssign.amount).toBe(300_000);
	});

	test('"Assign $X" assigns what the Target still needs, so it reads Funded', async () => {
		const b = await budgetWithCategories();
		await b.assign('2026-09', b.groceries, 15_000);
		await b.spend('2026-09-20', -5_000, b.groceries);
		await b.owner.mutation(api.categories.functions.setTarget, {
			categoryId: b.groceries,
			target: { kind: 'monthly', amount: 40_000, mode: 'refill', dueDay: 20 }
		});
		const before = await b.view('2026-10');
		expect(before.groups[0]?.categories[0]).toMatchObject({
			name: 'Groceries',
			status: 'underfunded',
			target: { needed: 30_000 }
		});
		expect(before.upcoming).toEqual([
			{ id: b.groceries, name: 'Groceries', dueDate: '2026-10-20', amount: 40_000, funded: false }
		]);

		const assigned = await b.owner.mutation(api.budget.functions.assignNeeded, {
			month: '2026-10',
			categoryId: b.groceries
		});

		const after = await b.view('2026-10');
		expect(assigned).toEqual({
			added: 30_000,
			applied: [{ categoryId: b.groceries, before: 0, after: 30_000 }]
		});
		expect(after.groups[0]?.categories[0]).toMatchObject({
			assigned: 30_000,
			available: 40_000,
			status: 'funded',
			target: { needed: 0, progress: 1 }
		});
		expect(after.upcoming).toMatchObject([{ id: b.groceries, funded: true }]);
		expect(after.readyToAssign.amount).toBe(before.readyToAssign.amount - 30_000);
		const assignedOnceNothingIsLeft = await b.owner.mutation(api.budget.functions.assignNeeded, {
			month: '2026-10',
			categoryId: b.groceries
		});
		expect(assignedOnceNothingIsLeft).toEqual({ added: 0, applied: [] });
	});

	test('a repeating By date Target rolls to its next date only after its due month ends', async () => {
		const b = await budgetWithCategories();
		await b.owner.mutation(api.categories.functions.setTarget, {
			categoryId: b.rent,
			target: { kind: 'byDate', amount: 12_000, firstDate: '2026-11-03', everyMonths: 3 }
		});
		for (const month of ['2026-10', '2026-11']) {
			await b.owner.mutation(api.budget.functions.assignNeeded, { month, categoryId: b.rent });
		}
		await b.spend('2026-11-03', -12_000, b.rent);

		const lateNovemberPastTheDate = '2026-11-25';
		const rentIn = async (month: string) =>
			(await b.view(month, lateNovemberPastTheDate)).groups[0]?.categories[1];
		const stillItsDueMonth = '2026-11';
		expect(await rentIn(stillItsDueMonth)).toMatchObject({
			name: 'Rent',
			assigned: 6_000,
			target: { dueDate: '2026-11-03', needed: 0 }
		});
		const decemberThroughFebruary = 3;
		expect(await rentIn('2026-12')).toMatchObject({
			target: { dueDate: '2027-02-03', needed: 12_000 / decemberThroughFebruary }
		});
	});
});

describe('applyPlan', () => {
	test('writes multiple assignments atomically, deletes zeros, and supports undo via expected checks', async () => {
		const b = await budgetWithCategories();
		await b.assign('2026-09', b.groceries, 20_000);
		await b.assign('2026-10', b.groceries, 10_000);
		await b.assign('2026-10', b.rent, 50_000);

		const result = await b.owner.mutation(api.budget.functions.applyPlan, {
			month: '2026-10',
			changes: [
				{ categoryId: b.groceries, amount: -20_000 },
				{ categoryId: b.rent, amount: 0 }
			],
			expected: [
				{ categoryId: b.groceries, assigned: 10_000 },
				{ categoryId: b.rent, assigned: 50_000 }
			]
		});

		expect(result).toEqual({
			month: '2026-10',
			applied: [
				{ categoryId: b.groceries, before: 10_000, after: -20_000 },
				{ categoryId: b.rent, before: 50_000, after: 0 }
			]
		});
		const octoberRows = await b.t.run((ctx) => assignmentsIn(ctx, '2026-10'));
		expect(octoberRows.map(({ categoryId, amount }) => ({ categoryId, amount }))).toEqual([
			{ categoryId: b.groceries, amount: -20_000 }
		]);

		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.applyPlan, {
					month: '2026-10',
					changes: [
						{ categoryId: b.groceries, amount: 5_000 },
						{ categoryId: b.rent, amount: 15_000 }
					],
					expected: [
						{ categoryId: b.groceries, assigned: -20_000 },
						{ categoryId: b.rent, assigned: 1_000 }
					]
				})
			)
		).toBe('INVALID_INPUT');
		const afterConflict = await b.view('2026-10');
		expect(afterConflict.groups[0]?.categories).toMatchObject([
			{ id: b.groceries, assigned: -20_000, available: 0 },
			{ id: b.rent, assigned: 0, available: 0 }
		]);
	});

	test('refuses empty, duplicate, over-limit, mismatched expected, non-assignable, fractional, and pre-cutover plans', async () => {
		const b = await budgetWithCategories();
		const manyIds: Id<'categories'>[] = [];
		for (let i = 0; i < 201; i++) {
			manyIds.push(
				await b.owner.mutation(api.categories.functions.create, {
					groupId: b.everyday,
					name: `Extra ${String(i)}`
				})
			);
		}
		const invalidPlans = [
			{ month: '2026-10', changes: [], expected: [] },
			{
				month: '2026-10',
				changes: [
					{ categoryId: b.groceries, amount: 100 },
					{ categoryId: b.groceries, amount: 200 }
				],
				expected: [
					{ categoryId: b.groceries, assigned: 0 },
					{ categoryId: b.rent, assigned: 0 }
				]
			},
			{
				month: '2026-10',
				changes: manyIds.map((categoryId) => ({ categoryId, amount: 100 })),
				expected: manyIds.map((categoryId) => ({ categoryId, assigned: 0 }))
			},
			{
				month: '2026-10',
				changes: [{ categoryId: b.groceries, amount: 100 }],
				expected: []
			},
			{
				month: '2026-10',
				changes: [{ categoryId: b.groceries, amount: 100 }],
				expected: [{ categoryId: b.rent, assigned: 0 }]
			},
			{
				month: '2026-10',
				changes: [{ categoryId: b.readyToAssignId, amount: 100 }],
				expected: [{ categoryId: b.readyToAssignId, assigned: 0 }]
			},
			{
				month: '2026-10',
				changes: [{ categoryId: b.groceries, amount: 10.5 }],
				expected: [{ categoryId: b.groceries, assigned: 0 }]
			},
			{
				month: '2026-07',
				changes: [{ categoryId: b.groceries, amount: 100 }],
				expected: [{ categoryId: b.groceries, assigned: 0 }]
			}
		];
		for (const plan of invalidPlans) {
			expect(await publicErrorCode(b.owner.mutation(api.budget.functions.applyPlan, plan))).toBe(
				'INVALID_INPUT'
			);
		}
		expect((await b.view('2026-10')).readyToAssign.amount).toBe(300_000);
	});

	test('rejects atomically when expectedAvailable mismatches current computed available', async () => {
		const b = await budgetWithCategories();
		await b.assign('2026-10', b.groceries, 20_000);
		await b.spend('2026-10-12', -5_000, b.groceries);

		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.applyPlan, {
					month: '2026-10',
					changes: [{ categoryId: b.groceries, amount: 0 }],
					expected: [{ categoryId: b.groceries, assigned: 20_000 }],
					expectedAvailable: [{ categoryId: b.groceries, available: 20_000 }]
				})
			)
		).toBe('INVALID_INPUT');
		expect((await b.view('2026-10')).groups[0]?.categories[0]).toMatchObject({
			assigned: 20_000,
			available: 15_000
		});

		await b.owner.mutation(api.budget.functions.applyPlan, {
			month: '2026-10',
			changes: [{ categoryId: b.groceries, amount: 5_000 }],
			expected: [{ categoryId: b.groceries, assigned: 20_000 }],
			expectedAvailable: [{ categoryId: b.groceries, available: 15_000 }]
		});
		expect((await b.view('2026-10')).groups[0]?.categories[0]).toMatchObject({
			assigned: 5_000,
			available: 0
		});
	});

	test('accepts multi-month carryover expectedAvailable above MAX_CENTS and validates expectedReadyToAssign atomically', async () => {
		const b = await budgetWithCategories();
		const sixHundredBillion = 600_000_000_000;
		const onePointTwoTrillion = 1_200_000_000_000;
		await b.assign('2026-08', b.groceries, sixHundredBillion);
		await b.assign('2026-09', b.groceries, sixHundredBillion);
		const currentRta = (await b.view('2026-10')).readyToAssign.amount;

		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.applyPlan, {
					month: '2026-10',
					changes: [{ categoryId: b.groceries, amount: -100 }],
					expected: [{ categoryId: b.groceries, assigned: 0 }],
					expectedAvailable: [{ categoryId: b.groceries, available: 10.5 }]
				})
			)
		).toBe('INVALID_INPUT');

		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.applyPlan, {
					month: '2026-10',
					changes: [{ categoryId: b.groceries, amount: -100 }],
					expected: [{ categoryId: b.groceries, assigned: 0 }],
					expectedAvailable: [{ categoryId: b.groceries, available: onePointTwoTrillion - 1 }],
					expectedReadyToAssign: currentRta
				})
			)
		).toBe('INVALID_INPUT');

		await b.owner.mutation(api.budget.functions.applyPlan, {
			month: '2026-10',
			changes: [{ categoryId: b.groceries, amount: -100 }],
			expected: [{ categoryId: b.groceries, assigned: 0 }],
			expectedAvailable: [{ categoryId: b.groceries, available: onePointTwoTrillion }],
			expectedReadyToAssign: currentRta
		});
		expect((await b.view('2026-10')).groups[0]?.categories[0]).toMatchObject({
			assigned: -100,
			available: onePointTwoTrillion - 100
		});

		const rtaBeforeOtherMonthEdit = (await b.view('2026-10')).readyToAssign.amount;
		await b.assign('2026-11', b.rent, 20_000);
		expect(
			await publicErrorCode(
				b.owner.mutation(api.budget.functions.applyPlan, {
					month: '2026-10',
					changes: [{ categoryId: b.rent, amount: 10_000 }],
					expected: [{ categoryId: b.rent, assigned: 0 }],
					expectedReadyToAssign: rtaBeforeOtherMonthEdit
				})
			)
		).toBe('INVALID_INPUT');
		expect((await b.view('2026-10')).groups[0]?.categories[1]).toMatchObject({ assigned: 0 });
	});
});

describe('Categories', () => {
	test('list in their groups, ready for a Transaction to take', async () => {
		const b = await budgetWithCategories();
		const bills = await b.owner.mutation(api.categories.functions.createGroup, { name: ' Bills ' });
		const phone = await b.owner.mutation(api.categories.functions.create, {
			groupId: bills,
			name: 'Phone'
		});

		expect(await b.owner.query(api.categories.functions.list, {})).toEqual({
			readyToAssignId: b.readyToAssignId,
			groups: [
				{
					_id: b.everyday,
					name: 'Everyday',
					hidden: false,
					categories: [
						{ _id: b.groceries, name: 'Groceries', hidden: false },
						{ _id: b.rent, name: 'Rent', hidden: false }
					]
				},
				{
					_id: bills,
					name: 'Bills',
					hidden: false,
					categories: [{ _id: phone, name: 'Phone', hidden: false }]
				}
			]
		});
	});

	test('cannot be added to the Ready to Assign system group', async () => {
		const b = await budgetWithCategories();
		const systemGroup = await b.t.run(
			async (ctx) => (await ctx.db.get('categories', b.readyToAssignId))?.groupId
		);
		assert(systemGroup !== undefined, 'No system group.');

		expect(
			await publicErrorCode(
				b.owner.mutation(api.categories.functions.create, { groupId: systemGroup, name: 'Sneaky' })
			)
		).toBe('INVALID_INPUT');
	});

	test('show on the Transaction list, with none for Uncategorized', async () => {
		const b = await budgetWithCategories();
		await b.spend('2026-08-10', -35_000, b.groceries);
		await b.spend('2026-08-11', -500);

		const { page } = await b.owner.query(api.transactions.functions.list, {
			accountId: b.checking,
			paginationOpts: { numItems: 10, cursor: null }
		});
		expect(page.map((row) => [row.payeeName, row.categoryName])).toEqual([
			['Corner Grocer', null],
			['Corner Grocer', 'Groceries'],
			['Starting Balance', 'Ready to Assign']
		]);
	});
});
