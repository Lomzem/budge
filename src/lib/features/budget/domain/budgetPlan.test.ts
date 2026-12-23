import { describe, expect, test } from 'vitest';

import { computeBudget, type BudgetInput, type Target } from './budget';
import {
	MAX_PLAN_CHANGES,
	planAutoAssign,
	planNeedsConfirmation,
	planRecoverReadyToAssign
} from './budgetPlan';

type CategoryId = 'groceries' | 'rent' | 'fun' | 'secret' | 'readyToAssign' | 'cardPayment';
type GroupId = 'system' | 'cards' | 'everyday';
type AccountId = 'checking' | 'card';

function fixtureBudget() {
	const groceriesTarget: Target = { kind: 'monthly', mode: 'refill', amount: 30_000 };
	const funTarget: Target = { kind: 'monthly', mode: 'refill', amount: 10_000 };
	const input: BudgetInput<CategoryId, GroupId, AccountId> = {
		month: '2026-10',
		today: '2026-10-15',
		cutoverDate: '2026-08-01',
		groups: [
			{ id: 'system', name: 'Ready to Assign', position: -2, kind: 'readyToAssign' },
			{ id: 'cards', name: 'Credit Card Payments', position: -1, kind: 'creditCardPayments' },
			{ id: 'everyday', name: 'Everyday', position: 0, kind: 'normal' }
		],
		categories: [
			{
				id: 'readyToAssign',
				groupId: 'system',
				name: 'Ready to Assign',
				position: 0,
				kind: 'readyToAssign'
			},
			{
				id: 'cardPayment',
				groupId: 'cards',
				name: 'Card',
				position: 0,
				kind: 'creditCardPayment',
				accountId: 'card'
			},
			{
				id: 'groceries',
				groupId: 'everyday',
				name: 'Groceries',
				position: 0,
				kind: 'normal',
				target: groceriesTarget
			},
			{ id: 'rent', groupId: 'everyday', name: 'Rent', position: 1, kind: 'normal' },
			{
				id: 'fun',
				groupId: 'everyday',
				name: 'Fun',
				position: 2,
				kind: 'normal',
				target: funTarget
			},
			{
				id: 'secret',
				groupId: 'everyday',
				name: 'Secret',
				position: 3,
				kind: 'normal',
				hidden: true
			}
		],
		assignments: [
			{ month: '2026-08', categoryId: 'groceries', amount: 20_000 },
			{ month: '2026-09', categoryId: 'groceries', amount: 24_000 },
			{ month: '2026-09', categoryId: 'rent', amount: 50_000 },
			{ month: '2026-10', categoryId: 'groceries', amount: 10_000 },
			{ month: '2026-10', categoryId: 'rent', amount: 5_000 },
			{ month: '2026-10', categoryId: 'fun', amount: 18_000 },
			{ month: '2026-10', categoryId: 'secret', amount: 4_000 },
			{ month: '2026-10', categoryId: 'cardPayment', amount: 2_000 }
		],
		monthlyTotals: [
			{
				month: '2026-08',
				accountId: 'checking',
				bucket: 'readyToAssign',
				amount: 120_000,
				count: 1
			},
			{ month: '2026-08', accountId: 'card', bucket: 'cardPayment', amount: -10_000, count: 1 },
			{ month: '2026-08', accountId: 'checking', bucket: 'groceries', amount: -20_000, count: 2 },
			{ month: '2026-09', accountId: 'checking', bucket: 'groceries', amount: -24_000, count: 2 },
			{ month: '2026-09', accountId: 'checking', bucket: 'rent', amount: -50_000, count: 1 },
			{ month: '2026-10', accountId: 'checking', bucket: 'rent', amount: -12_000, count: 1 }
		],
		transactionsAfterToday: []
	};
	return computeBudget(input);
}

describe('planAutoAssign', () => {
	test('plans underfunded, coverOverspent, reduceOverfunding, resetAssigned, and resetAvailable excluding hidden categories', () => {
		const budget = fixtureBudget();

		const underfunded = planAutoAssign(budget, 'underfunded');
		expect(underfunded.changes).toEqual([
			{ categoryId: 'cardPayment', name: 'Card', before: 2_000, after: 10_000, delta: 8_000 },
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 30_000, delta: 20_000 },
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 12_000, delta: 7_000 }
		]);
		expect(underfunded.totalDelta).toBe(35_000);
		expect(underfunded.nextReadyToAssign).toBe(budget.readyToAssign.amount - 35_000);

		const cover = planAutoAssign(budget, 'coverOverspent');
		expect(cover.changes).toEqual([
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 12_000, delta: 7_000 }
		]);

		const reduce = planAutoAssign(budget, 'reduceOverfunding');
		expect(reduce.changes).toEqual([
			{ categoryId: 'fun', name: 'Fun', before: 18_000, after: 10_000, delta: -8_000 }
		]);

		const resetAssigned = planAutoAssign(budget, 'resetAssigned', ['groceries', 'rent']);
		expect(resetAssigned.changes).toEqual([
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 0, delta: -10_000 },
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 0, delta: -5_000 }
		]);
		expect(resetAssigned.createsOverspendingCount).toBe(1);

		const resetAvailable = planAutoAssign(budget, 'resetAvailable', ['fun', 'rent']);
		expect(resetAvailable.changes).toEqual([
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 12_000, delta: 7_000 },
			{ categoryId: 'fun', name: 'Fun', before: 18_000, after: 0, delta: -18_000 }
		]);
	});

	test('excludes credit card payment categories from reset and history modes while keeping underfunded', () => {
		const budget = fixtureBudget();

		expect(planAutoAssign(budget, 'assignedLastMonth').changes).toEqual([
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 24_000, delta: 14_000 },
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 50_000, delta: 45_000 },
			{ categoryId: 'fun', name: 'Fun', before: 18_000, after: 0, delta: -18_000 }
		]);

		expect(planAutoAssign(budget, 'spentLastMonth').changes).toEqual([
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 24_000, delta: 14_000 },
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 50_000, delta: 45_000 },
			{ categoryId: 'fun', name: 'Fun', before: 18_000, after: 0, delta: -18_000 }
		]);

		expect(planAutoAssign(budget, 'averageAssigned', ['cardPayment', 'groceries']).changes).toEqual(
			[{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 22_000, delta: 12_000 }]
		);

		expect(planAutoAssign(budget, 'averageSpent', ['cardPayment', 'groceries']).changes).toEqual([
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 22_000, delta: 12_000 }
		]);

		for (const mode of [
			'resetAssigned',
			'resetAvailable',
			'reduceOverfunding',
			'assignedLastMonth',
			'spentLastMonth',
			'averageAssigned',
			'averageSpent'
		] as const) {
			expect(
				planAutoAssign(budget, mode, ['cardPayment']).changes,
				`${mode} should exclude card payments`
			).toEqual([]);
		}

		expect(planAutoAssign(budget, 'underfunded', ['cardPayment']).changes).toEqual([
			{ categoryId: 'cardPayment', name: 'Card', before: 2_000, after: 10_000, delta: 8_000 }
		]);
	});

	test('reduceOverfunding respects setAside sinking funds, refill, and byDate targets', () => {
		type Cat = 'emergency' | 'extraSetAside' | 'refillCat' | 'byDateCat' | 'rta';
		const input: BudgetInput<Cat, 'sys' | 'main', 'checking'> = {
			month: '2026-10',
			today: '2026-10-15',
			cutoverDate: '2026-08-01',
			groups: [
				{ id: 'sys', name: 'Ready to Assign', position: -1, kind: 'readyToAssign' },
				{ id: 'main', name: 'Main', position: 0, kind: 'normal' }
			],
			categories: [
				{ id: 'rta', groupId: 'sys', name: 'Ready to Assign', position: 0, kind: 'readyToAssign' },
				{
					id: 'emergency',
					groupId: 'main',
					name: 'Emergency Fund',
					position: 0,
					kind: 'normal',
					target: { kind: 'monthly', mode: 'setAside', amount: 10_000 }
				},
				{
					id: 'extraSetAside',
					groupId: 'main',
					name: 'Extra SetAside',
					position: 1,
					kind: 'normal',
					target: { kind: 'monthly', mode: 'setAside', amount: 10_000 }
				},
				{
					id: 'refillCat',
					groupId: 'main',
					name: 'Refill',
					position: 2,
					kind: 'normal',
					target: { kind: 'monthly', mode: 'refill', amount: 10_000 }
				},
				{
					id: 'byDateCat',
					groupId: 'main',
					name: 'Annual',
					position: 3,
					kind: 'normal',
					target: { kind: 'byDate', amount: 50_000, firstDate: '2026-12-01' }
				}
			],
			assignments: [
				{ month: '2026-08', categoryId: 'emergency', amount: 500_000 },
				{ month: '2026-10', categoryId: 'emergency', amount: 10_000 },
				{ month: '2026-08', categoryId: 'extraSetAside', amount: 100_000 },
				{ month: '2026-10', categoryId: 'extraSetAside', amount: 15_000 },
				{ month: '2026-09', categoryId: 'refillCat', amount: 8_000 },
				{ month: '2026-10', categoryId: 'refillCat', amount: 6_000 },
				{ month: '2026-09', categoryId: 'byDateCat', amount: 50_000 },
				{ month: '2026-10', categoryId: 'byDateCat', amount: 12_000 }
			],
			monthlyTotals: [
				{ month: '2026-08', accountId: 'checking', bucket: 'rta', amount: 1_000_000, count: 1 }
			],
			transactionsAfterToday: []
		};
		const budget = computeBudget(input);

		expect(planAutoAssign(budget, 'reduceOverfunding').changes).toEqual([
			{
				categoryId: 'extraSetAside',
				name: 'Extra SetAside',
				before: 15_000,
				after: 10_000,
				delta: -5_000
			},
			{ categoryId: 'refillCat', name: 'Refill', before: 6_000, after: 2_000, delta: -4_000 },
			{ categoryId: 'byDateCat', name: 'Annual', before: 12_000, after: 0, delta: -12_000 }
		]);
	});

	test('planNeedsConfirmation flags negative-RTA increases and newly-created overspending only', () => {
		const base = {
			mode: 'underfunded' as const,
			changes: [],
			affectedCount: 1,
			exceedsLimit: false
		};
		expect(
			planNeedsConfirmation({
				...base,
				totalDelta: 5_000,
				nextReadyToAssign: -1_000,
				createsOverspendingCount: 0
			})
		).toBe(true);
		expect(
			planNeedsConfirmation({
				...base,
				totalDelta: -5_000,
				nextReadyToAssign: -1_000,
				createsOverspendingCount: 0
			})
		).toBe(false);
		expect(
			planNeedsConfirmation({
				...base,
				mode: 'resetAssigned',
				totalDelta: -5_000,
				nextReadyToAssign: 10_000,
				createsOverspendingCount: 1
			})
		).toBe(true);
		expect(
			planNeedsConfirmation({
				...base,
				totalDelta: 5_000,
				nextReadyToAssign: 0,
				createsOverspendingCount: 0
			})
		).toBe(false);
	});
});

describe('planRecoverReadyToAssign', () => {
	test('ranks non-card visible donors in strict tiers: surplus > untargeted > funded > upcoming', () => {
		type Cat =
			| 'surplus'
			| 'untargetedA'
			| 'untargetedB'
			| 'funded'
			| 'upcoming'
			| 'cardPay'
			| 'rta';
		const input: BudgetInput<Cat, 'sys' | 'cards' | 'main', 'checking' | 'card'> = {
			month: '2026-10',
			today: '2026-10-15',
			cutoverDate: '2026-08-01',
			groups: [
				{ id: 'sys', name: 'Ready to Assign', position: -2, kind: 'readyToAssign' },
				{ id: 'cards', name: 'Credit Card Payments', position: -1, kind: 'creditCardPayments' },
				{ id: 'main', name: 'Main', position: 0, kind: 'normal' }
			],
			categories: [
				{ id: 'rta', groupId: 'sys', name: 'Ready to Assign', position: 0, kind: 'readyToAssign' },
				{
					id: 'cardPay',
					groupId: 'cards',
					name: 'Card',
					position: 0,
					kind: 'creditCardPayment',
					accountId: 'card'
				},
				{
					id: 'upcoming',
					groupId: 'main',
					name: 'Mortgage',
					position: 0,
					kind: 'normal',
					target: { kind: 'monthly', mode: 'refill', amount: 40_000, dueDay: 25 }
				},
				{
					id: 'funded',
					groupId: 'main',
					name: 'Groceries',
					position: 1,
					kind: 'normal',
					target: { kind: 'monthly', mode: 'refill', amount: 30_000 }
				},
				{ id: 'untargetedB', groupId: 'main', name: 'Zebra', position: 2, kind: 'normal' },
				{ id: 'untargetedA', groupId: 'main', name: 'Alpha', position: 3, kind: 'normal' },
				{
					id: 'surplus',
					groupId: 'main',
					name: 'Fun',
					position: 4,
					kind: 'normal',
					target: { kind: 'monthly', mode: 'refill', amount: 10_000 }
				}
			],
			assignments: [
				{ month: '2026-10', categoryId: 'cardPay', amount: 50_000 },
				{ month: '2026-10', categoryId: 'upcoming', amount: 40_000 },
				{ month: '2026-10', categoryId: 'funded', amount: 30_000 },
				{ month: '2026-10', categoryId: 'untargetedB', amount: 5_000 },
				{ month: '2026-10', categoryId: 'untargetedA', amount: 5_000 },
				{ month: '2026-10', categoryId: 'surplus', amount: 16_000 }
			],
			monthlyTotals: [
				{ month: '2026-08', accountId: 'checking', bucket: 'rta', amount: 100_000, count: 1 }
			],
			transactionsAfterToday: []
		};
		const budget = computeBudget(input);

		const coverSurplusAndUntargeted = planRecoverReadyToAssign(budget, 12_000);
		expect(
			coverSurplusAndUntargeted.donors.map(({ categoryId, tier, available, overfunded, take }) => ({
				categoryId,
				tier,
				available,
				overfunded,
				take
			}))
		).toEqual([
			{
				categoryId: 'surplus',
				tier: 'surplus',
				available: 16_000,
				overfunded: 6_000,
				take: 12_000
			},
			{
				categoryId: 'untargetedA',
				tier: 'untargeted',
				available: 5_000,
				overfunded: 0,
				take: 5_000
			},
			{
				categoryId: 'untargetedB',
				tier: 'untargeted',
				available: 5_000,
				overfunded: 0,
				take: 5_000
			},
			{ categoryId: 'funded', tier: 'funded', available: 30_000, overfunded: 0, take: 12_000 },
			{ categoryId: 'upcoming', tier: 'upcoming', available: 40_000, overfunded: 0, take: 12_000 }
		]);
		expect(coverSurplusAndUntargeted.autoChanges).toEqual([
			{ categoryId: 'surplus', name: 'Fun', before: 16_000, after: 10_000, delta: -6_000 },
			{ categoryId: 'untargetedA', name: 'Alpha', before: 5_000, after: 0, delta: -5_000 },
			{ categoryId: 'untargetedB', name: 'Zebra', before: 5_000, after: 4_000, delta: -1_000 }
		]);
		expect(coverSurplusAndUntargeted.coveredAmount).toBe(12_000);
		expect(coverSurplusAndUntargeted.remainingDeficit).toBe(0);

		const reachesUpcoming = planRecoverReadyToAssign(budget, 60_000);
		expect(reachesUpcoming.autoChanges).toEqual([
			{ categoryId: 'surplus', name: 'Fun', before: 16_000, after: 0, delta: -16_000 },
			{ categoryId: 'untargetedA', name: 'Alpha', before: 5_000, after: 0, delta: -5_000 },
			{ categoryId: 'untargetedB', name: 'Zebra', before: 5_000, after: 0, delta: -5_000 },
			{ categoryId: 'funded', name: 'Groceries', before: 30_000, after: 0, delta: -30_000 },
			{ categoryId: 'upcoming', name: 'Mortgage', before: 40_000, after: 36_000, delta: -4_000 }
		]);
		expect(reachesUpcoming.coveredAmount).toBe(60_000);
		expect(reachesUpcoming.remainingDeficit).toBe(0);
	});

	test('flags whole-budget and recovery plans over MAX_PLAN_CHANGES without truncating them', () => {
		const count = MAX_PLAN_CHANGES + 1;
		const ids = Array.from({ length: count }, (_, i) => `cat_${String(i)}`);
		const baseInput: BudgetInput<string, 'sys' | 'main', 'checking'> = {
			month: '2026-10',
			today: '2026-10-15',
			cutoverDate: '2026-08-01',
			groups: [
				{ id: 'sys', name: 'Ready to Assign', position: -1, kind: 'readyToAssign' },
				{ id: 'main', name: 'Main', position: 0, kind: 'normal' }
			],
			categories: [
				{ id: 'rta', groupId: 'sys', name: 'Ready to Assign', position: 0, kind: 'readyToAssign' },
				...ids.map((id, position) => ({
					id,
					groupId: 'main' as const,
					name: `Cat ${String(position)}`,
					position,
					kind: 'normal' as const,
					target: { kind: 'monthly' as const, mode: 'setAside' as const, amount: 1 }
				}))
			],
			assignments: [],
			monthlyTotals: [
				{ month: '2026-10', accountId: 'checking', bucket: 'rta', amount: count, count: 1 }
			],
			transactionsAfterToday: []
		};
		const underfunded = planAutoAssign(computeBudget(baseInput), 'underfunded');
		expect(underfunded.changes).toHaveLength(count);
		expect(underfunded.exceedsLimit).toBe(true);

		const scoped = planAutoAssign(
			computeBudget(baseInput),
			'underfunded',
			ids.slice(0, MAX_PLAN_CHANGES)
		);
		expect(scoped.changes).toHaveLength(MAX_PLAN_CHANGES);
		expect(scoped.exceedsLimit).toBe(false);

		const overassignedBudget = computeBudget({
			...baseInput,
			assignments: ids.map((categoryId) => ({ month: '2026-10', categoryId, amount: 2 })),
			monthlyTotals: [
				{ month: '2026-10', accountId: 'checking', bucket: 'rta', amount: count, count: 1 }
			]
		});
		const recovery = planRecoverReadyToAssign(overassignedBudget);
		expect(recovery.autoChanges).toHaveLength(count);
		expect(recovery.exceedsLimit).toBe(true);
	});
});
