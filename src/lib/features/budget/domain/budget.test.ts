import { assert, describe, expect, test } from 'vitest';

import {
	applyAssignedBatch,
	applyAssignedDelta,
	computeBudget,
	overfundedOf,
	type BudgetChange,
	type BudgetInput,
	type Target
} from './budget';

type CategoryId = 'groceries' | 'rent' | 'readyToAssign' | 'discoverPayment' | 'visaPayment';
type GroupId = 'everyday' | 'system' | 'cards' | 'bills';
type AccountId = 'checking' | 'savings' | 'discover' | 'visa';
type Input = BudgetInput<CategoryId, GroupId, AccountId>;

function budget(change: Partial<Input> = {}): Input {
	return {
		month: '2026-10',
		today: '2026-10-15',
		cutoverDate: '2026-08-01',
		groups: [
			{ id: 'system', name: 'Ready to Assign', position: 0, kind: 'readyToAssign' },
			{ id: 'everyday', name: 'Everyday', position: 1, kind: 'normal' }
		],
		categories: [
			{
				id: 'readyToAssign',
				groupId: 'system',
				name: 'Ready to Assign',
				position: 0,
				kind: 'readyToAssign'
			},
			{ id: 'rent', groupId: 'everyday', name: 'Rent', position: 1, kind: 'normal' },
			{ id: 'groceries', groupId: 'everyday', name: 'Groceries', position: 0, kind: 'normal' }
		],
		assignments: [],
		monthlyTotals: [],
		transactionsAfterToday: [],
		...change
	};
}

function category(result: ReturnType<typeof computeBudget>, name: string) {
	const found = result.groups.flatMap((group) => group.categories).find((c) => c.name === name);
	assert(found, `No Category named ${name}`);
	return found;
}

describe('Available', () => {
	test('is prior Available plus Assigned plus Activity, and an overspend carries forward with nothing resetting it at month-end', () => {
		const input = budget({
			assignments: [
				{ month: '2026-08', categoryId: 'groceries', amount: 30_000 },
				{ month: '2026-10', categoryId: 'groceries', amount: 10_000 }
			],
			monthlyTotals: [
				{ month: '2026-08', accountId: 'checking', bucket: 'groceries', amount: -20_000, count: 3 },
				{ month: '2026-09', accountId: 'checking', bucket: 'groceries', amount: -25_000, count: 4 },
				{ month: '2026-10', accountId: 'checking', bucket: 'groceries', amount: -2_000, count: 1 }
			]
		});

		expect(category(computeBudget({ ...input, month: '2026-09' }), 'Groceries')).toMatchObject({
			assigned: 0,
			activity: -25_000,
			available: -15_000
		});
		expect(category(computeBudget(input), 'Groceries')).toMatchObject({
			assigned: 10_000,
			activity: -2_000,
			available: -7_000
		});
	});
});

test('a Category is left over from last month with what it had Available then', () => {
	const input = budget({
		assignments: [
			{ month: '2026-08', categoryId: 'groceries', amount: 30_000 },
			{ month: '2026-10', categoryId: 'groceries', amount: 10_000 },
			{ month: '2026-10', categoryId: 'rent', amount: 145_000 }
		],
		monthlyTotals: [
			{ month: '2026-08', accountId: 'checking', bucket: 'groceries', amount: -45_000, count: 2 },
			{ month: '2026-10', accountId: 'checking', bucket: 'groceries', amount: -2_000, count: 1 }
		]
	});

	expect(category(computeBudget(input), 'Groceries')).toMatchObject({
		priorAvailable: -15_000,
		assigned: 10_000,
		activity: -2_000,
		available: -7_000
	});
	expect(category(computeBudget(input), 'Rent')).toMatchObject({ priorAvailable: 0 });
});

describe('Ready to Assign', () => {
	test('is the same in every month, and Assigned in a future month reduces it now', () => {
		const input = budget({
			monthlyTotals: [
				{
					month: '2026-08',
					accountId: 'checking',
					bucket: 'readyToAssign',
					amount: 300_000,
					count: 1
				}
			],
			assignments: [
				{ month: '2026-08', categoryId: 'rent', amount: 145_000 },
				{ month: '2026-12', categoryId: 'groceries', amount: 20_000 }
			]
		});

		for (const month of ['2026-08', '2026-10', '2027-01']) {
			expect(computeBudget({ ...input, month }).readyToAssign.amount).toBe(135_000);
		}
	});

	test('counts future-dated income only once its date arrives, but a future-dated outflow now, since money cannot be spent twice', () => {
		const paycheck = { date: '2026-10-31', amount: 230_000, categoryId: 'readyToAssign' as const };
		const bill = { date: '2026-10-20', amount: -5_000, categoryId: null };
		const input = budget({
			monthlyTotals: [
				{
					month: '2026-08',
					accountId: 'checking',
					bucket: 'readyToAssign',
					amount: 100_000,
					count: 1
				},
				{
					month: '2026-10',
					accountId: 'checking',
					bucket: 'readyToAssign',
					amount: 230_000,
					count: 1
				},
				{
					month: '2026-10',
					accountId: 'checking',
					bucket: 'uncategorized',
					amount: -5_000,
					count: 1
				}
			],
			transactionsAfterToday: [paycheck, bill]
		});

		expect(computeBudget(input).readyToAssign.amount).toBe(95_000);
		expect(computeBudget({ ...input, today: '2026-10-31' }).readyToAssign.amount).toBe(325_000);
	});
});

test('a refund to a normal Category adds to that Category, not to Ready to Assign', () => {
	const result = computeBudget(
		budget({
			monthlyTotals: [
				{
					month: '2026-08',
					accountId: 'checking',
					bucket: 'readyToAssign',
					amount: 100_000,
					count: 1
				},
				{ month: '2026-10', accountId: 'checking', bucket: 'groceries', amount: 1_250, count: 1 }
			],
			transactionsAfterToday: []
		})
	);

	expect(category(result, 'Groceries')).toMatchObject({ activity: 1_250, available: 1_250 });
	expect(result.readyToAssign.amount).toBe(100_000);
});

describe('Uncategorized Transactions', () => {
	const categorized = budget({
		monthlyTotals: [
			{
				month: '2026-09',
				accountId: 'checking',
				bucket: 'readyToAssign',
				amount: 230_000,
				count: 1
			},
			{
				month: '2026-10',
				accountId: 'checking',
				bucket: 'readyToAssign',
				amount: -4_000,
				count: 1
			},
			{ month: '2026-10', accountId: 'checking', bucket: 'readyToAssign', amount: 50_000, count: 1 }
		],
		transactionsAfterToday: [{ date: '2026-10-28', amount: 50_000, categoryId: 'readyToAssign' }]
	});
	const uncategorized = budget({
		monthlyTotals: [
			{
				month: '2026-09',
				accountId: 'checking',
				bucket: 'readyToAssign',
				amount: 230_000,
				count: 1
			},
			{
				month: '2026-10',
				accountId: 'checking',
				bucket: 'uncategorized',
				amount: -4_000,
				count: 1
			},
			{ month: '2026-10', accountId: 'checking', bucket: 'uncategorized', amount: 50_000, count: 1 }
		],
		transactionsAfterToday: [{ date: '2026-10-28', amount: 50_000, categoryId: null }]
	});

	test('count exactly as if categorized to Ready to Assign', () => {
		expect(computeBudget(uncategorized).readyToAssign.amount).toBe(
			computeBudget(categorized).readyToAssign.amount
		);
		expect(computeBudget(uncategorized).readyToAssign.amount).toBe(226_000);
	});

	test('are reported as the part of Ready to Assign they make up, and counted', () => {
		const result = computeBudget(uncategorized);

		expect(result.readyToAssign.uncategorized).toBe(-4_000);
		expect(result.uncategorizedCount).toBe(2);
		expect(computeBudget(categorized)).toMatchObject({
			readyToAssign: { uncategorized: 0 },
			uncategorizedCount: 0
		});
	});
});

test('a Transfer between Cash Accounts touches no Category and not Ready to Assign', () => {
	const without = budget({
		monthlyTotals: [
			{
				month: '2026-09',
				accountId: 'checking',
				bucket: 'readyToAssign',
				amount: 230_000,
				count: 1
			},
			{ month: '2026-10', accountId: 'checking', bucket: 'groceries', amount: -6_000, count: 1 }
		],
		assignments: [{ month: '2026-10', categoryId: 'groceries', amount: 10_000 }]
	});
	const bothSidesOfAFiveHundredDollarTransfer = [
		{
			month: '2026-10',
			accountId: 'checking',
			bucket: 'transfer' as const,
			amount: -50_000,
			count: 1
		},
		{
			month: '2026-10',
			accountId: 'checking',
			bucket: 'transfer' as const,
			amount: 50_000,
			count: 1
		}
	];
	const withTransfer = {
		...without,
		monthlyTotals: [...without.monthlyTotals, ...bothSidesOfAFiveHundredDollarTransfer]
	};

	const result = computeBudget(withTransfer);
	expect(result).toEqual(computeBudget(without));
	expect(result.readyToAssign).toMatchObject({ amount: 220_000, uncategorized: 0 });
	expect(result.uncategorizedCount).toBe(0);
});

test('groups show their totals, and overspent Categories are listed in table order', () => {
	const result = computeBudget(
		budget({
			assignments: [
				{ month: '2026-10', categoryId: 'rent', amount: 145_000 },
				{ month: '2026-10', categoryId: 'groceries', amount: 20_000 }
			],
			monthlyTotals: [
				{ month: '2026-10', accountId: 'checking', bucket: 'rent', amount: -150_000, count: 1 },
				{ month: '2026-10', accountId: 'checking', bucket: 'groceries', amount: -6_000, count: 2 }
			]
		})
	);

	const zeroHistory = {
		lastMonthAssigned: 0,
		lastMonthSpent: 0,
		avgAssigned: 0,
		avgSpent: 0,
		overfunded: 0
	};
	expect(result.groups).toEqual([
		{
			id: 'everyday',
			name: 'Everyday',
			kind: 'normal',
			assigned: 165_000,
			activity: -156_000,
			available: 9_000,
			categories: [
				{
					id: 'groceries',
					name: 'Groceries',
					priorAvailable: 0,
					assigned: 20_000,
					activity: -6_000,
					available: 14_000,
					status: 'funded',
					target: null,
					payment: null,
					history: zeroHistory
				},
				{
					id: 'rent',
					name: 'Rent',
					priorAvailable: 0,
					assigned: 145_000,
					activity: -150_000,
					available: -5_000,
					status: 'overspent',
					target: null,
					payment: null,
					history: zeroHistory
				}
			]
		}
	]);
	expect(result.overspent).toEqual([{ id: 'rent', name: 'Rent', available: -5_000 }]);
});

describe('a hidden Category', () => {
	const spending = {
		assignments: [
			{ month: '2026-10', categoryId: 'rent', amount: 145_000 },
			{ month: '2026-10', categoryId: 'groceries', amount: 20_000 }
		],
		monthlyTotals: [
			{ month: '2026-10', accountId: 'checking', bucket: 'rent', amount: -150_000, count: 1 },
			{ month: '2026-10', accountId: 'checking', bucket: 'groceries', amount: -6_000, count: 2 }
		]
	} satisfies Partial<Input>;
	const shown = budget(spending);
	const rentHidden = budget({
		...spending,
		categories: shown.categories.map((c) => (c.id === 'rent' ? { ...c, hidden: true } : c))
	});

	test('leaves the budget table but still counts in its group totals, listed with the hidden ones', () => {
		const result = computeBudget(rentHidden);

		const zeroHistory = {
			lastMonthAssigned: 0,
			lastMonthSpent: 0,
			avgAssigned: 0,
			avgSpent: 0,
			overfunded: 0
		};
		expect(result.groups).toEqual([
			{
				id: 'everyday',
				name: 'Everyday',
				kind: 'normal',
				assigned: 165_000,
				activity: -156_000,
				available: 9_000,
				categories: [
					{
						id: 'groceries',
						name: 'Groceries',
						priorAvailable: 0,
						assigned: 20_000,
						activity: -6_000,
						available: 14_000,
						status: 'funded',
						target: null,
						payment: null,
						history: zeroHistory
					}
				]
			}
		]);
		expect(result.hidden).toEqual([
			{
				id: 'rent',
				name: 'Rent',
				priorAvailable: 0,
				assigned: 145_000,
				activity: -150_000,
				available: -5_000,
				status: 'overspent',
				target: null,
				payment: null,
				history: zeroHistory
			}
		]);
	});

	test('still counts in Ready to Assign and stays listed while overspent', () => {
		expect(computeBudget(rentHidden).readyToAssign).toEqual(computeBudget(shown).readyToAssign);
		expect(computeBudget(rentHidden).overspent).toEqual([
			{ id: 'rent', name: 'Rent', available: -5_000 }
		]);
	});

	test('in a hidden group leaves the table with its group', () => {
		const result = computeBudget(
			budget({
				...spending,
				groups: shown.groups.map((g) => (g.id === 'everyday' ? { ...g, hidden: true } : g))
			})
		);

		expect(result.groups).toEqual([]);
		expect(result.hidden.map((c) => c.name)).toEqual(['Groceries', 'Rent']);
		expect(result.readyToAssign).toEqual(computeBudget(shown).readyToAssign);
	});
});

function withCard(change: Partial<Input> = {}): Input {
	const input = budget(change);
	return {
		...input,
		groups: [
			...input.groups,
			{ id: 'cards', name: 'Credit Card Payments', position: -1, kind: 'creditCardPayments' }
		],
		categories: [
			...input.categories,
			{
				id: 'discoverPayment',
				groupId: 'cards',
				name: 'Discover',
				position: 0,
				kind: 'creditCardPayment',
				accountId: 'discover'
			}
		]
	};
}

describe('a Credit Card Account', () => {
	const income = {
		month: '2026-08',
		accountId: 'checking',
		bucket: 'readyToAssign',
		amount: 100_000,
		count: 1
	} as const;
	const groceries30 = { month: '2026-10', categoryId: 'groceries', amount: 3_000 } as const;
	const purchase = {
		month: '2026-10',
		accountId: 'discover',
		bucket: 'groceries',
		amount: -5_000,
		count: 1
	} as const;

	test('moves a categorized purchase in full to its Payment Category, overspending the Category', () => {
		const result = computeBudget(
			withCard({ assignments: [groceries30], monthlyTotals: [income, purchase] })
		);

		expect(category(result, 'Groceries')).toMatchObject({ activity: -5_000, available: -2_000 });
		expect(category(result, 'Discover')).toMatchObject({ activity: 5_000, available: 5_000 });
		expect(result.readyToAssign.amount).toBe(97_000);
		expect(result.groups.map((g) => g.name)).toEqual(['Credit Card Payments', 'Everyday']);
	});

	test('reverses the move for a refund', () => {
		const refund = { ...purchase, amount: 2_000 };
		const result = computeBudget(
			withCard({ assignments: [groceries30], monthlyTotals: [income, purchase, refund] })
		);

		expect(category(result, 'Groceries')).toMatchObject({ available: 0 });
		expect(category(result, 'Discover')).toMatchObject({ activity: 3_000, available: 3_000 });
	});

	test('moves an Uncategorized purchase as if categorized to Ready to Assign', () => {
		const categorized = withCard({
			monthlyTotals: [income, { ...purchase, bucket: 'readyToAssign' }]
		});
		const uncategorized = withCard({
			monthlyTotals: [income, { ...purchase, bucket: 'uncategorized' }]
		});

		const result = computeBudget(uncategorized);
		expect(result.readyToAssign).toMatchObject({ amount: 95_000, uncategorized: -5_000 });
		expect(result.uncategorizedCount).toBe(1);
		expect(category(result, 'Discover').available).toBe(5_000);
		expect(computeBudget(categorized).readyToAssign.amount).toBe(95_000);
		expect(category(computeBudget(categorized), 'Discover').available).toBe(5_000);
	});

	test('counts a card payment, a Transfer from a Cash Account, in the Payment Category only', () => {
		const without = withCard({ assignments: [groceries30], monthlyTotals: [income, purchase] });
		const payment = [
			{ month: '2026-10', accountId: 'checking', bucket: 'transfer', amount: -4_000, count: 1 },
			{ month: '2026-10', accountId: 'discover', bucket: 'transfer', amount: 4_000, count: 1 }
		] as const;
		const result = computeBudget({
			...without,
			monthlyTotals: [...without.monthlyTotals, ...payment]
		});

		expect(category(result, 'Discover')).toMatchObject({ activity: 1_000, available: 1_000 });
		expect(category(result, 'Groceries')).toEqual(category(computeBudget(without), 'Groceries'));
		expect(result.readyToAssign).toEqual(computeBudget(without).readyToAssign);
	});

	test("leaves a card's starting debt out of every Category and Ready to Assign: it sits in the card's own Payment Category, where the move cancels it", () => {
		const startingDebt = {
			month: '2026-08',
			accountId: 'discover',
			bucket: 'discoverPayment',
			amount: -60_000,
			count: 1
		} as const;
		const result = computeBudget(withCard({ monthlyTotals: [income, startingDebt] }));

		expect(category(result, 'Discover')).toMatchObject({ activity: 0, available: 0 });
		expect(result.readyToAssign).toMatchObject({ amount: 100_000, uncategorized: 0 });
		expect(result.uncategorizedCount).toBe(0);
	});

	describe('Payment Category', () => {
		test('says how much is waiting on each Category overspent on the card, not by cash, and the debt not yet covered', () => {
			const rentByCash = {
				month: '2026-10',
				accountId: 'checking',
				bucket: 'rent',
				amount: -1_000,
				count: 1
			} as const;
			const startingDebt = {
				month: '2026-08',
				accountId: 'discover',
				bucket: 'discoverPayment',
				amount: -60_000,
				count: 1
			} as const;
			const result = computeBudget(
				withCard({
					assignments: [groceries30],
					monthlyTotals: [income, startingDebt, purchase, rentByCash]
				})
			);

			expect(category(result, 'Discover').payment).toEqual({
				accountId: 'discover',
				waitingOn: [{ id: 'groceries', name: 'Groceries', amount: 2_000 }],
				uncovered: 60_000
			});
			expect(category(result, 'Groceries').payment).toBeNull();
		});

		test('waits on no more than a Category is overspent, shared across cards in order', () => {
			const input = withCard({
				assignments: [groceries30],
				monthlyTotals: [
					income,
					{ ...purchase, amount: -2_000 },
					{ ...purchase, accountId: 'visa', amount: -4_000 }
				]
			});
			const visa = {
				id: 'visaPayment',
				groupId: 'cards',
				name: 'Visa',
				position: 1,
				kind: 'creditCardPayment',
				accountId: 'visa'
			} as const;
			const result = computeBudget({ ...input, categories: [...input.categories, visa] });

			const sixtyDollarsOfCardPurchasesAgainstThirtyAssigned = -3_000;
			expect(category(result, 'Groceries').available).toBe(
				sixtyDollarsOfCardPurchasesAgainstThirtyAssigned
			);
			expect(category(result, 'Discover').payment?.waitingOn).toEqual([
				{ id: 'groceries', name: 'Groceries', amount: 2_000 }
			]);
			expect(category(result, 'Visa').payment?.waitingOn).toEqual([
				{ id: 'groceries', name: 'Groceries', amount: 1_000 }
			]);
		});
	});
});

test('a Category with nothing Available has no funding status', () => {
	expect(category(computeBudget(budget()), 'Rent').status).toBe('empty');
});

test('the budget starts in the cutover month', () => {
	expect(computeBudget(budget()).firstMonth).toBe('2026-08');
	expect(computeBudget(budget({ cutoverDate: null })).firstMonth).toBeNull();
});

describe('the cash invariant', () => {
	function replayableSeededRandom(seed: number) {
		let state = seed;
		const next = () => {
			state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
			return state / 2_147_483_648;
		};
		return {
			int: (below: number) => Math.floor(next() * below),
			pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T
		};
	}

	test('projected assignments, moves, target funding and cash covers equal a complete recomputation', () => {
		const random = replayableSeededRandom(422);
		const { month, today } = budget();
		for (let i = 0; i < 400; i++) {
			const kind = random.pick(['setAssigned', 'moveMoney', 'cover', 'assignNeeded'] as const);
			const moving = kind === 'moveMoney';
			const amount = 1 + random.int(5000);
			const prior = random.int(5000);
			const assigned = random.int(10000) + amount;
			const spending =
				kind === 'cover' ? prior + assigned + amount : random.int(prior + assigned - amount + 1);
			const mode = random.pick(['refill', 'setAside'] as const);
			const goal = assigned + amount + (mode === 'refill' ? prior : 0);
			const target: Target | undefined =
				kind === 'assignNeeded' || i % 2 === 0
					? { kind: 'monthly', amount: goal, mode, dueDay: 20 }
					: undefined;
			const input = withCard({
				groups: [...budget().groups, { id: 'bills', name: 'Bills', position: 2, kind: 'normal' }],
				categories: budget().categories.map((c) => {
					if (c.id === 'groceries') return { ...c, target };
					if (c.id === 'rent')
						return { ...c, hidden: !moving, groupId: i % 3 === 0 ? 'bills' : 'everyday' };
					return c;
				}),
				monthlyTotals: [
					{ month, accountId: 'checking', bucket: 'readyToAssign', amount: 100000, count: 1 },
					{ month, accountId: 'checking', bucket: 'groceries', amount: -spending, count: 1 }
				],
				assignments: [
					{ month: '2026-09', categoryId: 'groceries', amount: prior },
					{ month, categoryId: 'groceries', amount: assigned },
					{ month, categoryId: 'rent', amount: 10000 },
					{ month: '2026-12', categoryId: 'rent', amount: 500 }
				]
			});
			const next = moving ? assigned - amount : assigned + amount;
			let change: BudgetChange<CategoryId>;
			if (moving) change = { kind, fromCategoryId: 'groceries', toCategoryId: 'rent', amount };
			else if (kind === 'setAssigned') change = { kind, categoryId: 'groceries', amount: next };
			else change = { kind, categoryId: 'groceries' };
			const before = computeBudget(input);
			const after = computeBudget({
				...input,
				assignments: input.assignments.map((row) =>
					row.month !== month
						? row
						: {
								...row,
								amount: row.categoryId === 'groceries' ? next : 10000 + (moving ? amount : 0)
							}
				)
			});
			expect(applyAssignedDelta(before, today, change), `${kind} case ${String(i)}`).toEqual(after);
			expect(before).toEqual(computeBudget(input));
		}
	});

	const months = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
	const buckets = ['groceries', 'rent', 'readyToAssign', null] as const;
	const accounts = ['checking', 'savings', 'discover'] as const;
	const isCash = (accountId: AccountId) => accountId !== 'discover';
	const cardsStartingDebtInItsOwnPaymentCategory = {
		accountId: 'discover' as const,
		date: '2026-08-01',
		amount: -60_000,
		categoryId: 'discoverPayment' as const
	};

	test.each([1, 2, 3, 4, 5, 6, 7, 8])(
		'cash = Ready to Assign + every Available, hidden or not, after any edits (sequence %i)',
		(seed) => {
			const rand = replayableSeededRandom(seed);
			const oddSequencesHideRentWhichStillHoldsMoney = seed % 2 === 1;
			const transactions: {
				accountId: AccountId;
				date: string;
				amount: number;
				categoryId: CategoryId | null;
			}[] = [cardsStartingDebtInItsOwnPaymentCategory];

			const transfers: { date: string; amount: number; from: AccountId; to: AccountId }[] = [];
			const assigned = new Map<string, number>();

			const afterEveryTransaction = '2027-01-01';
			const check = () => {
				const totals = new Map<string, { amount: number; count: number }>();
				const sides = transfers.flatMap(({ date, amount, from, to }) => [
					{ accountId: to, date, amount, bucket: 'transfer' },
					{ accountId: from, date, amount: -amount, bucket: 'transfer' }
				]);
				const all = [
					...transactions.map((t) => ({ ...t, bucket: t.categoryId ?? 'uncategorized' })),
					...sides
				];
				for (const t of all) {
					const key = `${t.date.slice(0, 7)}|${t.accountId}|${t.bucket}`;
					const row = totals.get(key) ?? { amount: 0, count: 0 };
					row.amount += t.amount;
					row.count += 1;
					totals.set(key, row);
				}
				const input = withCard({
					today: afterEveryTransaction,
					month: '2026-12',
					categories: budget().categories.map((c) =>
						c.id === 'rent' ? { ...c, hidden: oddSequencesHideRentWhichStillHoldsMoney } : c
					),
					assignments: [...assigned].map(([key, amount]) => {
						const [month = '', categoryId] = key.split('|');
						return { month, categoryId: categoryId as CategoryId, amount };
					}),
					monthlyTotals: [...totals].map(([key, row]) => {
						const [month = '', accountId, bucket] = key.split('|');
						return {
							month,
							accountId: accountId as AccountId,
							bucket: bucket as CategoryId | 'uncategorized' | 'transfer',
							...row
						};
					})
				});

				const cash = all.reduce((total, t) => total + (isCash(t.accountId) ? t.amount : 0), 0);
				const result = computeBudget(input);
				const available = [
					...result.groups.flatMap((group) => group.categories),
					...result.hidden
				].reduce((total, c) => total + c.available, 0);
				expect(result.readyToAssign.amount + available).toBe(cash);
				const earlier = computeBudget({ ...input, month: '2026-09' }).readyToAssign;
				expect(earlier.amount).toBe(result.readyToAssign.amount);
				expect(earlier.uncategorized).toBe(result.readyToAssign.uncategorized);
				const { breakdown } = result.readyToAssign;
				expect(
					breakdown.income +
						breakdown.uncategorized -
						breakdown.futureIncomeExcluded -
						breakdown.assignedThisMonth -
						breakdown.assignedOtherMonths
				).toBe(result.readyToAssign.amount);
			};

			for (let step = 0; step < 60; step++) {
				const action = transactions.length === 0 ? 0 : rand.int(5);
				const entry = () => ({
					accountId: rand.pick(accounts),
					date: `${rand.pick(months)}-${String(1 + rand.int(28)).padStart(2, '0')}`,
					amount: rand.int(200_000) - 120_000,
					categoryId: rand.pick(buckets)
				});
				if (action === 0) transactions.push(entry());
				else if (action === 1) transactions[rand.int(transactions.length)] = entry();
				else if (action === 2) transactions.splice(rand.int(transactions.length), 1);
				else if (action === 3) {
					const { date, amount } = entry();
					if (transfers.length > 0 && rand.int(3) === 0) transfers.pop();
					else if (rand.int(2) === 0)
						transfers.push({ date, amount, from: 'checking', to: 'savings' });
					else transfers.push({ date, amount: Math.abs(amount), from: 'checking', to: 'discover' });
				} else {
					const monthAndCategory = `${rand.pick(months)}|${rand.pick(['groceries', 'rent', 'discoverPayment'])}`;
					const assignedSometimesBackToZero = rand.pick([0, 5_000, 40_000, 125_000]);
					assigned.set(monthAndCategory, assignedSometimesBackToZero);
				}
				check();
			}
		}
	);
});

describe('Targets', () => {
	function groceriesWith(target: Target, change: Partial<Input> = {}) {
		const input = budget(change);
		return category(
			computeBudget({
				...input,
				categories: input.categories.map((c) => (c.id === 'groceries' ? { ...c, target } : c))
			}),
			'Groceries'
		);
	}

	test('a due day never changes what a Monthly Target needs', () => {
		const leftOver = {
			assignments: [{ month: '2026-09', categoryId: 'groceries' as const, amount: 10_000 }]
		};
		for (const mode of ['refill', 'setAside'] as const) {
			const without = groceriesWith({ kind: 'monthly', amount: 50_000, mode }, leftOver);
			const withDay = groceriesWith(
				{ kind: 'monthly', amount: 50_000, mode, dueDay: 20 },
				leftOver
			);
			expect(withDay.target?.needed).toBe(without.target?.needed);
		}
	});

	describe('a refill Monthly Target', () => {
		const refill: Target = { kind: 'monthly', amount: 50_000, mode: 'refill' };

		test('needs what tops Available up to the amount, counting what was left over', () => {
			const groceries = groceriesWith(refill, {
				assignments: [
					{ month: '2026-09', categoryId: 'groceries', amount: 40_000 },
					{ month: '2026-10', categoryId: 'groceries', amount: 5_000 }
				],
				monthlyTotals: [
					{
						month: '2026-09',
						accountId: 'checking',
						bucket: 'groceries',
						amount: -25_000,
						count: 2
					}
				]
			});

			const fiveHundredLessOneFiftyLeftOverAndFiftyAssigned = 30_000;
			const twoHundredOfFiveHundred = 0.4;
			expect(groceries).toMatchObject({
				status: 'underfunded',
				target: {
					definition: refill,
					needed: fiveHundredLessOneFiftyLeftOverAndFiftyAssigned,
					progress: twoHundredOfFiveHundred
				}
			});
		});
	});

	describe('a set aside Monthly Target', () => {
		const setAside: Target = { kind: 'monthly', amount: 20_000, mode: 'setAside' };
		const leftOver = {
			assignments: [{ month: '2026-09', categoryId: 'groceries' as const, amount: 100_000 }]
		};

		test('needs the amount Assigned this month, whatever was left over', () => {
			expect(groceriesWith(setAside, leftOver)).toMatchObject({
				status: 'underfunded',
				target: { needed: 20_000 }
			});
		});

		test('reads Funded once the amount is Assigned', () => {
			const funded = groceriesWith(setAside, {
				assignments: [
					...leftOver.assignments,
					{ month: '2026-10', categoryId: 'groceries', amount: 20_000 }
				]
			});

			expect(funded).toMatchObject({ status: 'funded', target: { needed: 0 } });
		});
	});

	describe('a By date Target', () => {
		const prime: Target = { kind: 'byDate', amount: 13_900, firstDate: '2027-03-03' };

		test('spreads the amount evenly over the months left, counting both ends', () => {
			const oneThirtyNineOverNovemberThroughMarch = 2_780;
			expect(groceriesWith(prime, { month: '2026-11' })).toMatchObject({
				status: 'underfunded',
				target: { needed: oneThirtyNineOverNovemberThroughMarch }
			});
		});

		test('rounds each month up to the cent, after what was left over and Assigned', () => {
			const groceries = groceriesWith(
				{ kind: 'byDate', amount: 10_000, firstDate: '2027-01-15' },
				{
					month: '2026-11',
					assignments: [
						{ month: '2026-10', categoryId: 'groceries', amount: 1_000 },
						{ month: '2026-11', categoryId: 'groceries', amount: 500 }
					]
				}
			);

			const thirtyAMonthOfTheNinetyStillToSaveLessFiveAssigned = 2_500;
			expect(groceries).toMatchObject({
				target: { needed: thirtyAMonthOfTheNinetyStillToSaveLessFiveAssigned }
			});
			expect(
				groceriesWith(
					{ kind: 'byDate', amount: 10_000, firstDate: '2027-01-15' },
					{
						month: '2026-11'
					}
				)
			).toMatchObject({ target: { needed: 3_334 } });
		});

		test('repeating, uses its date through the due month, then the date N months on', () => {
			const yearly: Target = { ...prime, everyMonths: 12 };
			const spentOnTime = {
				assignments: [{ month: '2027-03', categoryId: 'groceries' as const, amount: 13_900 }],
				monthlyTotals: [
					{
						month: '2027-03',
						accountId: 'checking' as const,
						bucket: 'groceries' as const,
						amount: -13_900,
						count: 1
					}
				]
			};

			expect(groceriesWith(yearly, { ...spentOnTime, month: '2027-03' })).toMatchObject({
				status: 'funded',
				target: { dueDate: '2027-03-03', needed: 0 }
			});
			const oneThirtyNineOverAprilThroughNextMarchRoundedUp = 1_159;
			expect(groceriesWith(yearly, { ...spentOnTime, month: '2027-04' })).toMatchObject({
				status: 'underfunded',
				target: { dueDate: '2028-03-03', needed: oneThirtyNineOverAprilThroughNextMarchRoundedUp }
			});
		});

		test('repeating, is counted from the first date, so a late day of the month stays put', () => {
			const monthly: Target = {
				kind: 'byDate',
				amount: 3_000,
				firstDate: '2027-01-31',
				everyMonths: 1
			};

			expect(groceriesWith(monthly, { month: '2027-02' })).toMatchObject({
				target: { dueDate: '2027-02-28' }
			});
			expect(groceriesWith(monthly, { month: '2027-03' })).toMatchObject({
				target: { dueDate: '2027-03-31' }
			});
		});

		test('not repeating, still wants the whole amount once its date has passed', () => {
			expect(groceriesWith(prime, { month: '2027-05' })).toMatchObject({
				target: { dueDate: '2027-03-03', needed: 13_900 }
			});
		});
	});
});

describe('the Upcoming list', () => {
	function withTargets(
		targets: Partial<Record<string, Target>>,
		change: Partial<BudgetInput<string, GroupId>> = {}
	) {
		const input: BudgetInput<string, GroupId> = { ...budget(), ...change };
		return computeBudget({
			...input,
			categories: input.categories.map((c) => {
				const target = targets[c.id];
				return target === undefined ? c : { ...c, target };
			})
		});
	}

	test('keeps missed one-time targets first until funded, even when viewing another month', () => {
		const targets = {
			groceries: { kind: 'byDate', amount: 5000, firstDate: '2026-09-03' },
			rent: { kind: 'monthly', mode: 'refill', amount: 50000, dueDay: 20 }
		} as const;
		const result = withTargets(targets);
		expect(result.upcoming).toMatchObject([
			{ id: 'groceries', dueDate: '2026-09-03', overdue: true, funded: false },
			{ id: 'rent', dueDate: '2026-10-20' }
		]);
		expect(category(result, 'Groceries').target?.needed).toBe(5000);
		expect(
			withTargets(targets, {
				month: '2026-09',
				assignments: [{ month: '2026-10', categoryId: 'groceries', amount: 5000 }]
			}).upcoming
		).toMatchObject([{ id: 'rent' }]);
	});

	test('lists Targets due in the next 30 days, soonest first, funded or not', () => {
		const result = withTargets(
			{
				rent: { kind: 'monthly', amount: 145_000, mode: 'refill', dueDay: 1 },
				groceries: { kind: 'monthly', amount: 20_000, mode: 'setAside', dueDay: 20 }
			},
			{ assignments: [{ month: '2026-10', categoryId: 'groceries', amount: 20_000 }] }
		);

		expect(result.upcoming).toEqual([
			{ id: 'groceries', name: 'Groceries', dueDate: '2026-10-20', amount: 20_000, funded: true },
			{ id: 'rent', name: 'Rent', dueDate: '2026-11-01', amount: 145_000, funded: false }
		]);
	});

	test('judges each Target funded in its due month, whichever month is viewed', () => {
		const rent: Target = { kind: 'monthly', amount: 145_000, mode: 'refill', dueDay: 1 };
		const novemberRent = {
			assignments: [{ month: '2026-11', categoryId: 'rent' as const, amount: 145_000 }]
		};

		for (const month of ['2026-09', '2026-10', '2026-12']) {
			expect(withTargets({ rent }, { ...novemberRent, month }).upcoming).toMatchObject([
				{ id: 'rent', dueDate: '2026-11-01', funded: true }
			]);
		}
	});

	test('lists hidden Categories too, and leaves out Targets due later and Monthly Targets with no due day', () => {
		const categories: BudgetInput<string, GroupId>['categories'] = [
			...budget().categories,
			{ id: 'prime', groupId: 'everyday', name: 'Prime', position: 2, kind: 'normal' },
			{ id: 'gift', groupId: 'everyday', name: 'Gift', position: 3, kind: 'normal' },
			{ id: 'old', groupId: 'everyday', name: 'Old', position: 4, kind: 'normal', hidden: true }
		];
		const lastDayInTheWindow = '2026-11-13';
		const firstDayAfterIt = '2026-11-14';
		const result = withTargets(
			{
				prime: { kind: 'byDate', amount: 13_900, firstDate: lastDayInTheWindow },
				gift: { kind: 'byDate', amount: 5_000, firstDate: firstDayAfterIt },
				groceries: { kind: 'monthly', amount: 20_000, mode: 'refill' },
				old: { kind: 'monthly', amount: 1_000, mode: 'refill', dueDay: 16 }
			},
			{ categories }
		);

		expect(result.upcoming.map((row) => row.name)).toEqual(['Old', 'Prime']);
	});

	test('takes the next date of a repeating By date Target once its date has passed', () => {
		const pastInItsUnfinishedDueMonthAndNotRepeating: Target = {
			kind: 'byDate',
			amount: 5_000,
			firstDate: '2026-10-01'
		};
		const result = withTargets({
			groceries: { kind: 'byDate', amount: 5_000, firstDate: '2026-09-20', everyMonths: 1 },
			rent: pastInItsUnfinishedDueMonthAndNotRepeating
		});

		expect(result.upcoming).toEqual([
			{
				id: 'rent',
				name: 'Rent',
				amount: 5_000,
				dueDate: '2026-10-01',
				overdue: true,
				funded: false
			},
			{ id: 'groceries', name: 'Groceries', amount: 5_000, dueDate: '2026-10-20', funded: false }
		]);
	});
});

describe('assignment projections', () => {
	const { month, today } = budget();
	const set = { kind: 'setAssigned', categoryId: 'groceries', amount: 0 } as const;
	const income = {
		month,
		accountId: 'checking',
		bucket: 'readyToAssign',
		amount: 10000,
		count: 1
	} as const;

	test('clearing the last cent removes funding, with Available and Ready to Assign updated together', () => {
		const input = budget({ monthlyTotals: [income] });
		const view = computeBudget({
			...input,
			assignments: [{ month, categoryId: 'groceries' as const, amount: 1 }]
		});
		expect(applyAssignedDelta(view, today, set)).toEqual(computeBudget(input));
	});

	test('covering overspending that a card waits on gives that card its cash back, even hidden and shared between cards', () => {
		const input = withCard({
			monthlyTotals: [
				income,
				{ month, accountId: 'discover', bucket: 'groceries', amount: -50, count: 1 }
			],
			assignments: [{ month, categoryId: 'rent', amount: 100 }]
		});
		const withHiddenCard = {
			...input,
			categories: input.categories.map((c) => ({ ...c, hidden: c.id === 'discoverPayment' }))
		};
		const cover = { kind: 'cover', categoryId: 'groceries' } as const;
		expect(applyAssignedDelta(computeBudget(withHiddenCard), today, cover)).toEqual(
			computeBudget({
				...withHiddenCard,
				assignments: [...input.assignments, { month, categoryId: 'groceries', amount: 50 }]
			})
		);
		for (const amount of [20, 50, 70]) {
			const move = {
				kind: 'moveMoney',
				fromCategoryId: 'rent',
				toCategoryId: 'groceries',
				amount
			} as const;
			const moved = [
				{ month, categoryId: 'rent', amount: 100 - amount },
				{ month, categoryId: 'groceries', amount }
			] as const;
			expect(applyAssignedDelta(computeBudget(withHiddenCard), today, move)).toEqual(
				computeBudget({ ...withHiddenCard, assignments: moved })
			);

			const twoCards = {
				...input,
				categories: [
					...input.categories,
					{
						id: 'dentist' as const,
						groupId: 'cards' as const,
						name: 'Second card',
						position: 1,
						kind: 'creditCardPayment' as const,
						accountId: 'savings' as const
					}
				],
				monthlyTotals: [
					...input.monthlyTotals,
					{ month, accountId: 'savings', bucket: 'groceries', amount: -30, count: 1 } as const
				]
			};
			expect(applyAssignedDelta(computeBudget(twoCards), today, move)).toEqual(
				computeBudget({ ...twoCards, assignments: moved })
			);
		}
	});

	test('a move pays a card from a Category, and is refused a projection when its source would newly go short', () => {
		const input = withCard({
			monthlyTotals: [income],
			assignments: [{ month, categoryId: 'rent', amount: 100 }]
		});
		const cash = computeBudget(input);
		const move = {
			kind: 'moveMoney',
			fromCategoryId: 'rent',
			toCategoryId: 'groceries',
			amount: 50
		} as const;
		expect(applyAssignedDelta(cash, today, { ...move, toCategoryId: 'discoverPayment' })).toEqual(
			computeBudget({
				...input,
				assignments: [
					{ month, categoryId: 'rent', amount: 50 },
					{ month, categoryId: 'discoverPayment', amount: 50 }
				]
			})
		);
		const spent = computeBudget({
			...input,
			monthlyTotals: [
				income,
				{ month, accountId: 'checking', bucket: 'rent' as const, amount: -60, count: 1 }
			]
		});
		expect(applyAssignedDelta(spent, today, move)).toBeUndefined();
		expect(applyAssignedDelta(cash, today, { ...move, amount: 101 })).toBeUndefined();
		expect(applyAssignedDelta(cash, today, { ...set, amount: -1 })).toBeUndefined();
		expect(applyAssignedDelta(cash, '2026-11-01', move)).toBeUndefined();
	});

	test('declines projections for next-month monthly targets (both setAside and refill) while projecting same-month targets', () => {
		const sameMonthSetAside: Target = {
			kind: 'monthly',
			mode: 'setAside',
			dueDay: 20,
			amount: 500
		};
		const sameMonthInput = budget({
			monthlyTotals: [income],
			categories: budget().categories.map((c) =>
				c.id === 'groceries' ? { ...c, target: sameMonthSetAside } : c
			)
		});
		const sameMonthView = computeBudget(sameMonthInput);
		expect(sameMonthView.upcoming[0]?.dueDate).toBe('2026-10-20');
		expect(
			applyAssignedDelta(sameMonthView, today, { kind: 'assignNeeded', categoryId: 'groceries' })
		).toEqual(
			computeBudget({
				...sameMonthInput,
				assignments: [{ month, categoryId: 'groceries', amount: 500 }]
			})
		);

		const setAside: Target = { kind: 'monthly', mode: 'setAside', dueDay: 1, amount: 500 };
		const nextMonthSetAsideView = computeBudget(
			budget({
				monthlyTotals: [
					income,
					{ month: '2026-11', accountId: 'checking', bucket: 'groceries', amount: -600, count: 1 }
				],
				assignments: [
					{ month: '2026-10', categoryId: 'groceries', amount: 100 },
					{ month: '2026-11', categoryId: 'groceries', amount: 500 }
				],
				categories: budget().categories.map((c) =>
					c.id === 'groceries' ? { ...c, target: setAside } : c
				)
			})
		);
		expect(nextMonthSetAsideView.upcoming[0]).toMatchObject({
			dueDate: '2026-11-01',
			funded: true
		});
		expect(
			applyAssignedDelta(nextMonthSetAsideView, today, {
				kind: 'setAssigned',
				categoryId: 'groceries',
				amount: 0
			})
		).toBeUndefined();
		expect(
			applyAssignedBatch(nextMonthSetAsideView, today, [{ categoryId: 'groceries', amount: 0 }], {
				allowOverspent: true
			})
		).toBeUndefined();

		const refill: Target = { kind: 'monthly', mode: 'refill', dueDay: 1, amount: 500 };
		const refillView = computeBudget(
			budget({
				monthlyTotals: [income],
				categories: budget().categories.map((c) =>
					c.id === 'groceries' ? { ...c, target: refill } : c
				)
			})
		);
		expect(refillView.upcoming[0]?.dueDate).toBe('2026-11-01');
		expect(
			applyAssignedDelta(refillView, today, { kind: 'assignNeeded', categoryId: 'groceries' })
		).toBeUndefined();
		expect(
			applyAssignedBatch(refillView, today, [{ categoryId: 'groceries', amount: 500 }], {
				allowOverspent: true
			})
		).toBeUndefined();
	});

	test('projects partial negative-RTA recovery, negative carryover assignments, and atomic batches', () => {
		const target: Target = { kind: 'monthly', mode: 'refill', amount: 5_000, dueDay: 20 };
		const input = budget({
			monthlyTotals: [income],
			categories: budget().categories.map((c) => (c.id === 'groceries' ? { ...c, target } : c)),
			assignments: [
				{ month: '2026-09', categoryId: 'groceries', amount: 8_000 },
				{ month, categoryId: 'rent', amount: 15_000 }
			]
		});
		const view = computeBudget(input);
		expect(view.readyToAssign.amount).toBe(-13_000);
		expect(category(view, 'Groceries').history.overfunded).toBe(3_000);

		const partialRecovery = applyAssignedDelta(view, today, {
			kind: 'setAssigned',
			categoryId: 'rent',
			amount: 10_000
		});
		expect(partialRecovery).toEqual(
			computeBudget({
				...input,
				assignments: [
					{ month: '2026-09', categoryId: 'groceries', amount: 8_000 },
					{ month, categoryId: 'rent', amount: 10_000 }
				]
			})
		);
		expect(partialRecovery?.readyToAssign.amount).toBe(-8_000);

		const batch = applyAssignedBatch(view, today, [
			{ categoryId: 'groceries', amount: -8_000 },
			{ categoryId: 'rent', amount: 10_000 }
		]);
		expect(batch).toEqual(
			computeBudget({
				...input,
				assignments: [
					{ month: '2026-09', categoryId: 'groceries', amount: 8_000 },
					{ month, categoryId: 'groceries', amount: -8_000 },
					{ month, categoryId: 'rent', amount: 10_000 }
				]
			})
		);
		expect(batch?.readyToAssign.amount).toBe(0);
		expect(batch && category(batch, 'Groceries').history.overfunded).toBe(0);

		const cashOverspend = computeBudget(
			budget({
				monthlyTotals: [
					income,
					{ month, accountId: 'checking', bucket: 'groceries', amount: -5_000, count: 1 }
				],
				assignments: [
					{ month, categoryId: 'groceries', amount: 3_000 },
					{ month, categoryId: 'rent', amount: 4_000 }
				]
			})
		);
		const relaxed = applyAssignedBatch(
			cashOverspend,
			today,
			[
				{ categoryId: 'groceries', amount: 0 },
				{ categoryId: 'rent', amount: 0 }
			],
			{ allowOverspent: true }
		);
		expect(relaxed?.readyToAssign.amount).toBe(10_000);
		expect(relaxed && category(relaxed, 'Groceries')).toMatchObject({
			assigned: 0,
			available: -5_000,
			status: 'overspent'
		});
		expect(relaxed && category(relaxed, 'Rent')).toMatchObject({
			assigned: 0,
			available: 0
		});
		expect(relaxed?.overspent).toEqual([{ id: 'groceries', name: 'Groceries', available: -5_000 }]);
	});

	test('falls back conservatively in applyAssignedBatch for non-current month, waitingOn, and overfunded card reductions', () => {
		const view = computeBudget(
			budget({
				month: '2026-11',
				today: '2026-10-15',
				monthlyTotals: [income],
				assignments: [{ month: '2026-11', categoryId: 'rent', amount: 5_000 }]
			})
		);
		expect(
			applyAssignedBatch(view, '2026-10-15', [{ categoryId: 'rent', amount: 2_000 }], {
				allowOverspent: true
			})
		).toBeUndefined();

		const cardView = computeBudget(
			withCard({
				monthlyTotals: [
					income,
					{ month, accountId: 'discover', bucket: 'groceries', amount: -5_000, count: 1 }
				],
				assignments: [
					{ month, categoryId: 'groceries', amount: 3_000 },
					{ month, categoryId: 'discoverPayment', amount: 2_000 }
				]
			})
		);
		expect(
			applyAssignedBatch(cardView, today, [{ categoryId: 'groceries', amount: 0 }], {
				allowOverspent: true
			})
		).toBeUndefined();
		expect(
			applyAssignedBatch(cardView, today, [{ categoryId: 'discoverPayment', amount: 1_000 }], {
				allowOverspent: true
			})
		).toBeUndefined();
	});

	test('falls back conservatively when a reduction creates new card-waiting overspending or re-exposes a funded overdue target', () => {
		const fundedCardInput = withCard({
			monthlyTotals: [
				income,
				{ month, accountId: 'discover', bucket: 'groceries', amount: -5_000, count: 1 }
			],
			assignments: [{ month, categoryId: 'groceries', amount: 5_000 }]
		});
		const fundedCardView = computeBudget(fundedCardInput);
		expect(category(fundedCardView, 'Groceries').available).toBe(0);
		expect(category(fundedCardView, 'Discover').payment?.waitingOn).toEqual([]);
		const authoritativeAfterReset = computeBudget({
			...fundedCardInput,
			assignments: [{ month, categoryId: 'groceries', amount: 0 }]
		});
		expect(category(authoritativeAfterReset, 'Discover').payment?.waitingOn).toEqual([
			{ id: 'groceries', name: 'Groceries', amount: 5_000 }
		]);
		expect(
			applyAssignedBatch(fundedCardView, today, [{ categoryId: 'groceries', amount: 0 }], {
				allowOverspent: true
			})
		).toBeUndefined();

		const overdueTarget: Target = { kind: 'byDate', amount: 5_000, firstDate: '2026-10-05' };
		const overdueInput = budget({
			monthlyTotals: [income],
			categories: budget().categories.map((c) =>
				c.id === 'groceries' ? { ...c, target: overdueTarget } : c
			),
			assignments: [{ month, categoryId: 'groceries', amount: 5_000 }]
		});
		const fundedOverdueView = computeBudget(overdueInput);
		expect(category(fundedOverdueView, 'Groceries').target?.needed).toBe(0);
		expect(fundedOverdueView.upcoming).toEqual([]);
		const authoritativeAfterOverdueReset = computeBudget({
			...overdueInput,
			assignments: [{ month, categoryId: 'groceries', amount: 2_000 }]
		});
		expect(authoritativeAfterOverdueReset.upcoming).toEqual([
			{
				id: 'groceries',
				name: 'Groceries',
				dueDate: '2026-10-05',
				amount: 5_000,
				overdue: true,
				funded: false
			}
		]);
		expect(
			applyAssignedBatch(fundedOverdueView, today, [{ categoryId: 'groceries', amount: 2_000 }], {
				allowOverspent: true
			})
		).toBeUndefined();
		expect(
			applyAssignedDelta(fundedOverdueView, today, {
				kind: 'setAssigned',
				categoryId: 'groceries',
				amount: 2_000
			})
		).toBeUndefined();
	});

	test('recomputes payment category target progress and declines reductions exposing prior-month card spend', () => {
		const cardTarget: Target = { kind: 'monthly', mode: 'setAside', amount: 200 };
		const baseCardInput = withCard({
			monthlyTotals: [
				income,
				{ month, accountId: 'discover', bucket: 'discoverPayment', amount: -100, count: 1 }
			]
		});
		const targetedCardInput = {
			...baseCardInput,
			categories: baseCardInput.categories.map((c) =>
				c.id === 'discoverPayment' ? { ...c, target: cardTarget } : c
			)
		};
		const targetedCardView = computeBudget(targetedCardInput);
		expect(
			applyAssignedBatch(
				targetedCardView,
				today,
				[{ categoryId: 'discoverPayment', amount: 200 }],
				{
					allowOverspent: true
				}
			)
		).toEqual(
			computeBudget({
				...targetedCardInput,
				assignments: [{ month, categoryId: 'discoverPayment', amount: 200 }]
			})
		);

		const priorCardInput = withCard({
			monthlyTotals: [
				income,
				{ month: '2026-09', accountId: 'discover', bucket: 'groceries', amount: -100, count: 1 }
			],
			assignments: [{ month, categoryId: 'groceries', amount: 100 }]
		});
		const priorCardView = computeBudget(priorCardInput);
		expect(category(priorCardView, 'Groceries')).toMatchObject({ activity: 0, available: 0 });
		expect(category(priorCardView, 'Discover').payment?.waitingOn).toEqual([]);
		expect(
			applyAssignedBatch(priorCardView, today, [{ categoryId: 'groceries', amount: 0 }], {
				allowOverspent: true
			})
		).toBeUndefined();

		const cashOnlyInput = budget({
			monthlyTotals: [
				income,
				{ month: '2026-09', accountId: 'checking', bucket: 'groceries', amount: -100, count: 1 }
			],
			assignments: [{ month, categoryId: 'groceries', amount: 100 }]
		});
		const cashOnlyView = computeBudget(cashOnlyInput);
		expect(
			applyAssignedBatch(cashOnlyView, today, [{ categoryId: 'groceries', amount: 0 }], {
				allowOverspent: true
			})
		).toEqual(computeBudget({ ...cashOnlyInput, assignments: [] }));
	});
});

describe('overfundedOf', () => {
	test('computes setAside from monthly excess without raiding carryover, and refill/byDate from excess available', () => {
		const setAside = {
			definition: { kind: 'monthly', mode: 'setAside', amount: 10_000 } as const,
			needed: 0,
			progress: 1,
			dueDate: null
		};
		expect(overfundedOf(510_000, 10_000, setAside, false)).toBe(0);
		expect(overfundedOf(515_000, 15_000, setAside, false)).toBe(5_000);
		expect(overfundedOf(3_000, 15_000, setAside, false)).toBe(3_000);
		expect(overfundedOf(515_000, 15_000, { ...setAside, needed: 100 }, false)).toBe(0);
		expect(overfundedOf(515_000, 15_000, setAside, true)).toBe(0);

		const refill = {
			definition: { kind: 'monthly', mode: 'refill', amount: 10_000 } as const,
			needed: 0,
			progress: 1,
			dueDate: null
		};
		expect(overfundedOf(17_000, 12_000, refill, false)).toBe(7_000);
		expect(overfundedOf(8_000, 12_000, refill, false)).toBe(0);

		const byDate = {
			definition: { kind: 'byDate', amount: 50_000, firstDate: '2026-12-01' } as const,
			needed: 0,
			progress: 1,
			dueDate: '2026-12-01'
		};
		expect(overfundedOf(62_000, 12_000, byDate, false)).toBe(12_000);
		expect(overfundedOf(40_000, 20_000, byDate, false)).toBe(0);
	});
});

describe('history summaries and Ready to Assign breakdown', () => {
	test('computes rolling averages bounded by cutover, nets refunds across accounts before spending, and excludes card spending', () => {
		const target: Target = { kind: 'monthly', mode: 'refill', amount: 10_000 };
		const input = withCard({
			month: '2026-10',
			today: '2026-10-15',
			cutoverDate: '2026-08-01',
			categories: withCard().categories.map((c) => (c.id === 'groceries' ? { ...c, target } : c)),
			assignments: [
				{ month: '2026-08', categoryId: 'groceries', amount: 12_000 },
				{ month: '2026-09', categoryId: 'groceries', amount: 18_000 },
				{ month: '2026-10', categoryId: 'groceries', amount: 15_000 },
				{ month: '2026-11', categoryId: 'rent', amount: 5_000 }
			],
			monthlyTotals: [
				{
					month: '2026-08',
					accountId: 'checking',
					bucket: 'readyToAssign',
					amount: 100_000,
					count: 1
				},
				{
					month: '2026-10',
					accountId: 'checking',
					bucket: 'readyToAssign',
					amount: 25_000,
					count: 1
				},
				{ month: '2026-08', accountId: 'checking', bucket: 'groceries', amount: -10_000, count: 2 },
				{ month: '2026-09', accountId: 'checking', bucket: 'groceries', amount: -9_000, count: 2 },
				{ month: '2026-09', accountId: 'discover', bucket: 'groceries', amount: 2_000, count: 1 },
				{ month: '2026-09', accountId: 'discover', bucket: 'rent', amount: -4_000, count: 1 }
			],
			transactionsAfterToday: [{ date: '2026-10-25', amount: 25_000, categoryId: 'readyToAssign' }]
		});

		const result = computeBudget(input);
		expect(result.readyToAssign).toEqual({
			amount: 50_000,
			uncategorized: 0,
			breakdown: {
				income: 125_000,
				uncategorized: 0,
				assignedThisMonth: 15_000,
				assignedOtherMonths: 35_000,
				futureIncomeExcluded: 25_000
			}
		});
		expect(category(result, 'Groceries').history).toEqual({
			lastMonthAssigned: 18_000,
			lastMonthSpent: 7_000,
			avgAssigned: 15_000,
			avgSpent: 8_500,
			overfunded: 18_000
		});
		expect(category(result, 'Discover').history).toEqual({
			lastMonthAssigned: 0,
			lastMonthSpent: 0,
			avgAssigned: 0,
			avgSpent: 0,
			overfunded: 0
		});
	});
});
