import { describe, expect, test } from 'vitest';

import { computeBudget, type BudgetInput, type Target } from './budget';
import { planAutoAssign, planRecoverReadyToAssign } from './budgetPlan';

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

	test('plans historical modes and skips card payment categories for spent modes', () => {
		const budget = fixtureBudget();

		expect(planAutoAssign(budget, 'assignedLastMonth').changes).toEqual([
			{ categoryId: 'cardPayment', name: 'Card', before: 2_000, after: 0, delta: -2_000 },
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 24_000, delta: 14_000 },
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 50_000, delta: 45_000 },
			{ categoryId: 'fun', name: 'Fun', before: 18_000, after: 0, delta: -18_000 }
		]);

		expect(planAutoAssign(budget, 'spentLastMonth').changes).toEqual([
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 24_000, delta: 14_000 },
			{ categoryId: 'rent', name: 'Rent', before: 5_000, after: 50_000, delta: 45_000 },
			{ categoryId: 'fun', name: 'Fun', before: 18_000, after: 0, delta: -18_000 }
		]);

		expect(planAutoAssign(budget, 'averageAssigned', ['groceries']).changes).toEqual([
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 22_000, delta: 12_000 }
		]);

		expect(planAutoAssign(budget, 'averageSpent', ['cardPayment', 'groceries']).changes).toEqual([
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 22_000, delta: 12_000 }
		]);
	});
});

describe('planRecoverReadyToAssign', () => {
	test('ranks non-card visible donors by available descending and draws greedily to cover deficit', () => {
		const budget = fixtureBudget();
		const overAssigned: typeof budget = {
			...budget,
			readyToAssign: { ...budget.readyToAssign, amount: -22_000 }
		};

		const full = planRecoverReadyToAssign(overAssigned);
		expect(full.deficit).toBe(22_000);
		expect(full.donors.map((d) => [d.categoryId, d.available])).toEqual([
			['fun', 18_000],
			['groceries', 10_000]
		]);
		expect(full.autoChanges).toEqual([
			{ categoryId: 'fun', name: 'Fun', before: 18_000, after: 0, delta: -18_000 },
			{ categoryId: 'groceries', name: 'Groceries', before: 10_000, after: 6_000, delta: -4_000 }
		]);
		expect(full.coveredAmount).toBe(22_000);
		expect(full.remainingDeficit).toBe(0);

		const partial = planRecoverReadyToAssign(overAssigned, 35_000);
		expect(partial.coveredAmount).toBe(28_000);
		expect(partial.remainingDeficit).toBe(7_000);
	});
});
