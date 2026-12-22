import { convexTest } from 'convex-test';
import { assert, describe, expect, test } from 'vitest';

import { addMonths } from '../../src/lib/shared/domain/date';
import { api, internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import schema from '../schema';
import {
	clerkIssuer,
	modules,
	ownerSubject,
	publicErrorCode,
	startBudget,
	useOwnerEnv
} from '../test.helper';

useOwnerEnv();

async function budgetWithGroceries() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 500_000], Savings: ['cash', 100_000] },
		groups: { Everyday: ['Groceries'] }
	});
	const { Checking: checking, Savings: savings } = backend.accounts;
	return {
		...backend,
		checking,
		savings,
		everyday: backend.groups.Everyday,
		groceries: backend.categories.Groceries
	};
}

type Budget = Awaited<ReturnType<typeof budgetWithGroceries>>;

async function layout(b: Budget) {
	const { groups } = await b.owner.query(api.categories.functions.list, {});
	return groups.map((g) => ({
		name: g.name,
		hidden: g.hidden,
		categories: g.categories.map((c) => (c.hidden ? `${c.name} (hidden)` : c.name))
	}));
}

async function enterHistory(b: Budget, dining: Id<'categories'>) {
	const assigned = new Map<string, number>();
	const assign = (month: string, categoryId: Id<'categories'>, amount: number) => {
		const key = `${month}|${categoryId}`;
		assigned.set(key, (assigned.get(key) ?? 0) + amount);
	};
	assign('2026-08', b.groceries, 40_000);
	assign('2026-08', dining, 9_000);
	assign('2026-09', dining, 12_000);
	assign('2026-10', b.groceries, 5_000);
	assign('2026-10', dining, -5_000);
	assign('2026-12', dining, 7_500);
	for (const [key, amount] of assigned) {
		const [month = '', categoryId] = key.split('|');
		await b.owner.mutation(api.budget.functions.setAssigned, {
			month,
			categoryId: categoryId as Id<'categories'>,
			amount
		});
	}

	const spend = (
		accountId: Id<'accounts'>,
		date: string,
		amount: number,
		categoryId: Id<'categories'>
	) =>
		b.owner.mutation(api.transactions.functions.create, {
			accountId,
			date,
			amount,
			payee: 'Sample Noodle Bar',
			categoryId,
			memo: ''
		});
	await spend(b.checking, '2026-08-04', -3_100, dining);
	await spend(b.checking, '2026-08-20', -35_000, b.groceries);
	await spend(b.savings, '2026-09-02', -19_900, dining);
	await spend(b.checking, '2026-09-15', -2_000, b.groceries);
	await spend(b.checking, '2026-10-01', 1_200, dining);
	await spend(b.checking, '2026-11-20', -4_400, dining);
	await b.owner.mutation(api.transactions.functions.create, {
		accountId: b.savings,
		date: '2026-09-21',
		amount: -5_000,
		payee: 'Sample Market Hall',
		memo: '',
		splits: [
			{ categoryId: dining, amount: -3_000, memo: 'Lunch' },
			{ categoryId: b.groceries, amount: -2_000, memo: '' }
		]
	});
}

async function groceriesByMonth(b: Budget) {
	const months = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'];
	return await Promise.all(
		months.map(async (month) => {
			const view = await b.owner.query(api.budget.functions.month, { month, today: '2026-11-25' });
			const row = view.groups.flatMap((g) => g.categories).find((c) => c.id === b.groceries);
			assert(row, 'Groceries is missing.');
			const { name, assigned, activity, available, status } = row;
			return {
				month,
				readyToAssign: view.readyToAssign,
				groceries: { name, assigned, activity, available, status }
			};
		})
	);
}

async function readTotals(b: Budget) {
	return await b.t.run(async (ctx) =>
		(await ctx.db.query('monthlyTotals').collect())
			.map(({ month, accountId, bucket, amount, count }) => ({
				month,
				accountId,
				bucket,
				amount,
				count
			}))
			.sort((x, y) =>
				`${x.month}${x.accountId}${x.bucket}`.localeCompare(`${y.month}${y.accountId}${y.bucket}`)
			)
	);
}

describe('deleting a Category', () => {
	test('previews exact counts through 250 and bounds reads for longer histories', async () => {
		const t = convexTest({ schema, modules, transactionLimits: { documentsRead: 760 } });
		const owner = t.withIdentity({ subject: ownerSubject, issuer: clerkIssuer });
		const groupId = await owner.mutation(api.categories.functions.createGroup, {
			name: 'Everyday'
		});
		const categoryId = await owner.mutation(api.categories.functions.create, {
			groupId,
			name: 'Dining'
		});
		const other = await owner.mutation(api.categories.functions.create, {
			groupId,
			name: 'Groceries'
		});
		const accountId = await t.run((ctx) =>
			ctx.db.insert('accounts', { name: 'Checking', kind: 'cash', position: 0 })
		);
		const preview = () => owner.query(api.categories.functions.mergePreview, { categoryId });
		const addHistory = (start: number, end: number) =>
			t.run(async (ctx) => {
				for (let i = start; i < end; i++) {
					const month = addMonths('2026-08', i);
					const date = `${month}-01`;
					const entry = {
						accountId,
						date,
						amount: -200,
						cleared: 'uncleared',
						approved: true
					} as const;
					await ctx.db.insert('transactions', { ...entry, categoryId });
					const transactionId = await ctx.db.insert('transactions', { ...entry, split: true });
					for (const id of [categoryId, other]) {
						await ctx.db.insert('transactionSplits', {
							transactionId,
							categoryId: id,
							amount: -100,
							date
						});
					}
					await ctx.db.insert('assignments', { month, categoryId, amount: 300 });
				}
			});

		await addHistory(0, 250);
		expect(await preview()).toEqual({
			transactions: 250,
			splitLines: 250,
			assignedMonths: 250,
			removesTarget: false
		});
		await addHistory(250, 251);
		const overLimit = {
			transactions: { moreThan: 250 },
			splitLines: { moreThan: 250 },
			assignedMonths: { moreThan: 250 },
			removesTarget: false
		};
		expect(await preview()).toEqual(overLimit);
		await addHistory(251, 260);
		expect(await preview()).toEqual(overLimit);
		expect(await owner.query(api.categories.functions.mergePreview, { categoryId: other })).toEqual(
			{
				transactions: 0,
				splitLines: { moreThan: 250 },
				assignedMonths: 0,
				removesTarget: false
			}
		);
	});

	test('leaves every month as if its history had been in the destination all along', async () => {
		const deleted = await budgetWithGroceries();
		const dining = await deleted.owner.mutation(api.categories.functions.create, {
			groupId: deleted.everyday,
			name: 'Dining Out'
		});
		await enterHistory(deleted, dining);
		await deleted.owner.mutation(api.categories.functions.setTarget, {
			categoryId: dining,
			target: { kind: 'monthly', mode: 'refill', amount: 10_000 }
		});
		expect(
			await deleted.owner.query(api.categories.functions.mergePreview, { categoryId: dining })
		).toEqual({
			transactions: 4,
			splitLines: 1,
			assignedMonths: 4,
			removesTarget: true
		});
		await deleted.owner.mutation(api.categories.functions.remove, {
			categoryId: dining,
			destinationId: deleted.groceries
		});

		const allAlong = await budgetWithGroceries();
		await enterHistory(allAlong, allAlong.groceries);

		expect(await groceriesByMonth(deleted)).toEqual(await groceriesByMonth(allAlong));
		expect(await layout(deleted)).toEqual([
			{ name: 'Everyday', hidden: false, categories: ['Groceries'] }
		]);
		const kept = await readTotals(deleted);
		await deleted.t.mutation(internal.maintenance.migrations.rebuildMonthlyTotals, {});
		expect(await readTotals(deleted)).toEqual(kept);
	});

	test('rebuilds the totals it touches from the Transactions, not the cache', async () => {
		const b = await budgetWithGroceries();
		const dining = await b.owner.mutation(api.categories.functions.create, {
			groupId: b.everyday,
			name: 'Dining Out'
		});
		await enterHistory(b, dining);
		await b.t.run(async (ctx) => {
			for (const row of await ctx.db.query('monthlyTotals').collect()) {
				const augustInCheckingHoldsBothCategories =
					row.bucket === b.groceries && row.month === '2026-08' && row.accountId === b.checking;
				const cacheDrifted = row.bucket === dining || augustInCheckingHoldsBothCategories;
				if (cacheDrifted) {
					await ctx.db.patch('monthlyTotals', row._id, { amount: row.amount + 999 });
				}
			}
		});
		await b.owner.mutation(api.categories.functions.remove, {
			categoryId: dining,
			destinationId: b.groceries
		});

		const kept = await readTotals(b);
		await b.t.mutation(internal.maintenance.migrations.rebuildMonthlyTotals, {});
		expect(kept).toEqual(await readTotals(b));
	});
});

describe('deleting a Category Group', () => {
	test('moves its Categories, with their history, to the end of the group picked', async () => {
		const b = await budgetWithGroceries();
		const fun = await b.owner.mutation(api.categories.functions.createGroup, { name: 'Fun' });
		const games = await b.owner.mutation(api.categories.functions.create, {
			groupId: fun,
			name: 'Games'
		});
		await b.owner.mutation(api.categories.functions.create, { groupId: fun, name: 'Concerts' });
		await b.owner.mutation(api.budget.functions.setAssigned, {
			month: '2026-09',
			categoryId: games,
			amount: 6_000
		});

		expect(
			await publicErrorCode(
				b.owner.mutation(api.categories.functions.removeGroup, { groupId: fun })
			)
		).toBe('INVALID_INPUT');
		await b.owner.mutation(api.categories.functions.removeGroup, {
			groupId: fun,
			destinationGroupId: b.everyday
		});

		expect(await layout(b)).toEqual([
			{ name: 'Everyday', hidden: false, categories: ['Groceries', 'Games', 'Concerts'] }
		]);
		const september = await b.owner.query(api.budget.functions.month, {
			month: '2026-09',
			today: '2026-09-15'
		});
		expect(september.groups[0]?.categories[1]).toMatchObject({ name: 'Games', available: 6_000 });
	});

	test('with no Categories needs no destination', async () => {
		const b = await budgetWithGroceries();
		const empty = await b.owner.mutation(api.categories.functions.createGroup, { name: 'Someday' });
		await b.owner.mutation(api.categories.functions.removeGroup, { groupId: empty });
		expect((await layout(b)).map((g) => g.name)).toEqual(['Everyday']);
	});
});

test('renaming trims the name and refuses a blank one', async () => {
	const b = await budgetWithGroceries();
	await b.owner.mutation(api.categories.functions.rename, {
		categoryId: b.groceries,
		name: ' Food '
	});
	await b.owner.mutation(api.categories.functions.renameGroup, {
		groupId: b.everyday,
		name: 'Daily'
	});
	expect(
		await publicErrorCode(
			b.owner.mutation(api.categories.functions.rename, { categoryId: b.groceries, name: '  ' })
		)
	).toBe('INVALID_INPUT');
	expect(await layout(b)).toEqual([{ name: 'Daily', hidden: false, categories: ['Food'] }]);
});

describe('reordering', () => {
	test('moves a Category within its group or into another', async () => {
		const b = await budgetWithGroceries();
		const bills = await b.owner.mutation(api.categories.functions.createGroup, { name: 'Bills' });
		const rent = await b.owner.mutation(api.categories.functions.create, {
			groupId: bills,
			name: 'Rent'
		});
		await b.owner.mutation(api.categories.functions.create, { groupId: bills, name: 'Phone' });
		const coffee = await b.owner.mutation(api.categories.functions.create, {
			groupId: b.everyday,
			name: 'Coffee'
		});

		await b.owner.mutation(api.categories.functions.move, {
			categoryId: coffee,
			groupId: b.everyday,
			index: 0
		});
		expect((await layout(b))[0]?.categories).toEqual(['Coffee', 'Groceries']);

		await b.owner.mutation(api.categories.functions.move, {
			categoryId: rent,
			groupId: b.everyday,
			index: 1
		});
		expect(await layout(b)).toEqual([
			{ name: 'Everyday', hidden: false, categories: ['Coffee', 'Rent', 'Groceries'] },
			{ name: 'Bills', hidden: false, categories: ['Phone'] }
		]);

		const indexPastTheEnd = 9;
		await b.owner.mutation(api.categories.functions.move, {
			categoryId: coffee,
			groupId: b.everyday,
			index: indexPastTheEnd
		});
		expect((await layout(b))[0]?.categories).toEqual(['Rent', 'Groceries', 'Coffee']);
	});

	test('moves a Category Group', async () => {
		const b = await budgetWithGroceries();
		await b.owner.mutation(api.categories.functions.createGroup, { name: 'Bills' });
		await b.owner.mutation(api.categories.functions.createGroup, { name: 'Goals' });
		await b.owner.mutation(api.categories.functions.moveGroup, { groupId: b.everyday, index: 2 });
		expect((await layout(b)).map((g) => g.name)).toEqual(['Bills', 'Goals', 'Everyday']);
	});
});

test('hiding takes a Category or group out of the budget table, and unhiding brings it back', async () => {
	const b = await budgetWithGroceries();
	await b.owner.mutation(api.budget.functions.setAssigned, {
		month: '2026-10',
		categoryId: b.groceries,
		amount: 25_000
	});
	const view = () =>
		b.owner.query(api.budget.functions.month, { month: '2026-10', today: '2026-10-15' });
	const before = await view();

	await b.owner.mutation(api.categories.functions.setHidden, {
		categoryId: b.groceries,
		hidden: true
	});
	const hidden = await view();
	expect(hidden.groups[0]?.categories).toEqual([]);
	expect(hidden.hidden).toMatchObject([{ name: 'Groceries', available: 25_000 }]);
	expect(hidden.readyToAssign).toEqual(before.readyToAssign);
	expect(await layout(b)).toEqual([
		{ name: 'Everyday', hidden: false, categories: ['Groceries (hidden)'] }
	]);

	await b.owner.mutation(api.categories.functions.setHidden, {
		categoryId: b.groceries,
		hidden: false
	});
	await b.owner.mutation(api.categories.functions.setGroupHidden, {
		groupId: b.everyday,
		hidden: true
	});
	expect((await view()).groups).toEqual([]);
	expect((await layout(b))[0]?.hidden).toBe(true);

	await b.owner.mutation(api.categories.functions.setGroupHidden, {
		groupId: b.everyday,
		hidden: false
	});
	expect(await view()).toEqual(before);
});

test('Budge manages Ready to Assign and its group, so the owner cannot change them', async () => {
	const b = await budgetWithGroceries();
	const systemGroup = await b.t.run(async (ctx) => {
		const category = await ctx.db.get('categories', b.readyToAssignId);
		assert(category !== null, 'Ready to Assign is missing.');
		return category.groupId;
	});
	const rta = b.readyToAssignId;
	const attempts = [
		b.owner.query(api.categories.functions.mergePreview, { categoryId: rta }),
		b.owner.mutation(api.categories.functions.rename, { categoryId: rta, name: 'Mine' }),
		b.owner.mutation(api.categories.functions.move, {
			categoryId: rta,
			groupId: b.everyday,
			index: 0
		}),
		b.owner.mutation(api.categories.functions.move, {
			categoryId: b.groceries,
			groupId: systemGroup,
			index: 0
		}),
		b.owner.mutation(api.categories.functions.setHidden, { categoryId: rta, hidden: true }),
		b.owner.mutation(api.categories.functions.remove, {
			categoryId: rta,
			destinationId: b.groceries
		}),
		b.owner.mutation(api.categories.functions.remove, {
			categoryId: b.groceries,
			destinationId: rta
		}),
		b.owner.mutation(api.categories.functions.renameGroup, { groupId: systemGroup, name: 'Mine' }),
		b.owner.mutation(api.categories.functions.moveGroup, { groupId: systemGroup, index: 0 }),
		b.owner.mutation(api.categories.functions.setGroupHidden, {
			groupId: systemGroup,
			hidden: true
		}),
		b.owner.mutation(api.categories.functions.removeGroup, {
			groupId: b.everyday,
			destinationGroupId: systemGroup
		}),
		b.owner.mutation(api.categories.functions.removeGroup, { groupId: systemGroup })
	];
	for (const attempt of attempts) expect(await publicErrorCode(attempt)).toBe('INVALID_INPUT');
	expect(await layout(b)).toEqual([{ name: 'Everyday', hidden: false, categories: ['Groceries'] }]);
	expect((await b.owner.query(api.categories.functions.list, {})).readyToAssignId).toBe(rta);
});

describe('a Target', () => {
	const groceriesIn = async (b: Budget) =>
		(await b.owner.query(api.budget.functions.month, { month: '2026-10', today: '2026-10-15' }))
			.groups[0]?.categories[0];

	test('can be set, edited, switched to another kind, and cleared', async () => {
		const b = await budgetWithGroceries();
		const setTarget = (
			target: Parameters<
				typeof b.owner.mutation<typeof api.categories.functions.setTarget>
			>[1]['target']
		) => b.owner.mutation(api.categories.functions.setTarget, { categoryId: b.groceries, target });

		await setTarget({ kind: 'monthly', amount: 50_000, mode: 'refill', dueDay: 1 });
		expect(await groceriesIn(b)).toMatchObject({
			target: { definition: { kind: 'monthly', amount: 50_000, mode: 'refill', dueDay: 1 } }
		});

		await setTarget({ kind: 'monthly', amount: 20_000, mode: 'setAside' });
		expect((await groceriesIn(b))?.target?.definition).toEqual({
			kind: 'monthly',
			amount: 20_000,
			mode: 'setAside'
		});

		await setTarget({ kind: 'byDate', amount: 13_900, firstDate: '2027-03-03' });
		expect((await groceriesIn(b))?.target?.definition).toEqual({
			kind: 'byDate',
			amount: 13_900,
			firstDate: '2027-03-03'
		});

		await setTarget(null);
		expect(await groceriesIn(b)).toMatchObject({ target: null });
	});

	test.each([
		['no amount', { kind: 'monthly', amount: 0, mode: 'refill' }],
		['a fraction of a cent', { kind: 'monthly', amount: 10.5, mode: 'refill' }],
		['a due day past 31', { kind: 'monthly', amount: 5_000, mode: 'refill', dueDay: 32 }],
		['a due day of 0', { kind: 'monthly', amount: 5_000, mode: 'refill', dueDay: 0 }],
		['a date that does not exist', { kind: 'byDate', amount: 5_000, firstDate: '2027-02-30' }],
		[
			'a repeat of no months',
			{ kind: 'byDate', amount: 5_000, firstDate: '2027-02-03', everyMonths: 0 }
		],
		[
			'a repeat of part of a month',
			{ kind: 'byDate', amount: 5_000, firstDate: '2027-02-03', everyMonths: 1.5 }
		]
	] as const)('refuses %s', async (_, target) => {
		const b = await budgetWithGroceries();

		expect(
			await publicErrorCode(
				b.owner.mutation(api.categories.functions.setTarget, { categoryId: b.groceries, target })
			)
		).toBe('INVALID_INPUT');
		expect(await groceriesIn(b)).toMatchObject({ target: null });
	});

	test('cannot be given to Ready to Assign', async () => {
		const b = await budgetWithGroceries();

		expect(
			await publicErrorCode(
				b.owner.mutation(api.categories.functions.setTarget, {
					categoryId: b.readyToAssignId,
					target: { kind: 'monthly', amount: 5_000, mode: 'refill' }
				})
			)
		).toBe('INVALID_INPUT');
	});
});
