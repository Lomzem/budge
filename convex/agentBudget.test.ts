import { afterEach, assert, beforeEach, describe, expect, test, vi } from 'vitest';

import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
	agentGet,
	agentPost,
	agentPostText,
	startBudget,
	useAgentKey,
	useOwnerEnv,
	type Backend
} from './test.helper';

useOwnerEnv();
useAgentKey();

interface CategoryView {
	id: string;
	name: string;
	assigned: number;
	available: number;
	target: { needed: number } | null;
	payment: { uncovered: number } | null;
}

interface BudgetView {
	readyToAssign: { amount: number };
	groups: { kind: string; categories: CategoryView[] }[];
}

const MID_MONTH = '2026-08-15';
const MONTH_END = '2026-08-31';

function ownersDateIs(today: string) {
	vi.setSystemTime(new Date(`${today}T12:00:00Z`));
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	ownersDateIs(MID_MONTH);
});

afterEach(() => {
	vi.useRealTimers();
});

async function budgetJson(t: Backend, today = MID_MONTH) {
	const response = await agentGet(t, `/agent/budget?month=2026-08&today=${today}`);
	expect(response.status).toBe(200);
	return (await response.json()) as BudgetView;
}

async function budgetOf(t: Backend, today = MID_MONTH) {
	const view = await budgetJson(t, today);
	const categories = view.groups.flatMap((group) => group.categories);
	const named = (name: string) => {
		const category = categories.find((c) => c.name === name);
		assert(category !== undefined, `No Category named ${name}`);
		return category;
	};
	return { readyToAssign: view.readyToAssign.amount, named };
}

async function household() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 300_000], Card: ['creditCard', -20_000] },
		groups: { Bills: ['Rent', 'Groceries', 'Dining'], Savings: ['Emergency Fund', 'Vacation'] }
	});
	const { owner, accounts, categories, readyToAssignId } = backend;
	const record = (date: string, amount: number, categoryId: Id<'categories'>) =>
		owner.mutation(api.transactions.create, {
			accountId: accounts.Checking,
			date,
			amount,
			payee: 'Sample Payee',
			categoryId,
			memo: ''
		});
	await owner.mutation(api.categories.setTarget, {
		categoryId: categories.Rent,
		target: { kind: 'monthly', amount: 120_000, mode: 'refill' }
	});
	await owner.mutation(api.budget.setAssigned, {
		month: '2026-08',
		categoryId: categories['Emergency Fund'],
		amount: 50_000
	});
	await record('2026-08-05', -5_000, categories.Groceries);
	await record('2026-08-06', -3_000, categories.Dining);
	await record('2026-08-20', 50_000, readyToAssignId);
	const card = (await budgetOf(backend.t)).named('Card').id as Id<'categories'>;
	return { ...backend, ids: { ...categories, Card: card } };
}

type Household = Awaited<ReturnType<typeof household>>;

function assign(t: Backend, operations: unknown[], today = MID_MONTH) {
	return agentPost(t, '/agent/budget/assign', { month: '2026-08', today, operations });
}

async function assigned(t: Backend, operations: unknown[], today = MID_MONTH) {
	const response = await assign(t, operations, today);
	expect(response.status, await response.clone().text()).toBe(200);
	expect(response.headers.get('content-type')).toBe('application/json');
	return (await response.json()) as {
		month: string;
		readyToAssign: number;
		results: { amount: number }[];
		updatedCategories: { categoryId: string; assigned: number; available: number }[];
	};
}

describe('assigning money through the agent', () => {
	test('sets Assigned and moves money in exact cents', async () => {
		const { t, ids } = await household();

		const answer = await assigned(t, [
			{ op: 'setAssigned', categoryId: ids.Vacation, amount: 19.99 },
			{
				op: 'moveMoney',
				fromCategoryId: ids['Emergency Fund'],
				toCategoryId: ids.Vacation,
				amount: 0.01
			}
		]);

		expect(answer).toEqual({
			month: '2026-08',
			readyToAssign: 2_480.01,
			results: [
				{ op: 'setAssigned', categoryId: ids.Vacation, amount: 19.99 },
				{
					op: 'moveMoney',
					fromCategoryId: ids['Emergency Fund'],
					toCategoryId: ids.Vacation,
					amount: 0.01
				}
			],
			updatedCategories: [
				{ categoryId: ids.Vacation, assigned: 20, available: 20 },
				{ categoryId: ids['Emergency Fund'], assigned: 499.99, available: 499.99 }
			]
		});
		const budget = await budgetOf(t);
		expect(budget.readyToAssign).toBe(2_480.01);
		expect(budget.named('Vacation')).toMatchObject({ assigned: 20, available: 20 });
		expect(budget.named('Emergency Fund')).toMatchObject({ assigned: 499.99, available: 499.99 });
	});

	test('covers Overspending from another Category or from Ready to Assign', async () => {
		const { t, ids } = await household();

		const answer = await assigned(t, [
			{ op: 'cover', categoryId: ids.Groceries, fromCategoryId: ids['Emergency Fund'] },
			{ op: 'cover', categoryId: ids.Dining }
		]);

		expect(answer.results).toEqual([
			{
				op: 'cover',
				categoryId: ids.Groceries,
				fromCategoryId: ids['Emergency Fund'],
				amount: 50
			},
			{ op: 'cover', categoryId: ids.Dining, fromCategoryId: null, amount: 30 }
		]);
		const budget = await budgetOf(t);
		expect(budget.readyToAssign).toBe(2_470);
		expect(budget.named('Emergency Fund')).toMatchObject({ assigned: 450, available: 450 });
		expect(budget.named('Groceries')).toMatchObject({ assigned: 50, available: 0 });
		expect(budget.named('Dining')).toMatchObject({ assigned: 30, available: 0 });
	});

	test('assigns what a Target and a Credit Card Payment Category still need', async () => {
		const { t, ids } = await household();

		const answer = await assigned(t, [
			{ op: 'assignNeeded', categoryId: ids.Rent },
			{ op: 'assignNeeded', categoryId: ids.Card }
		]);

		expect(answer.results).toEqual([
			{ op: 'assignNeeded', categoryId: ids.Rent, amount: 1_200 },
			{ op: 'assignNeeded', categoryId: ids.Card, amount: 200 }
		]);
		const budget = await budgetOf(t);
		expect(budget.readyToAssign).toBe(1_100);
		expect(budget.named('Rent')).toMatchObject({ available: 1_200, target: { needed: 0 } });
		expect(budget.named('Card')).toMatchObject({ available: 200, payment: { uncovered: 0 } });
	});

	test('lets each operation see the ones before it in the same batch', async () => {
		const { t, ids } = await household();

		const answer = await assigned(t, [
			{ op: 'setAssigned', categoryId: ids.Rent, amount: 1_000 },
			{ op: 'assignNeeded', categoryId: ids.Rent },
			{ op: 'setAssigned', categoryId: ids.Groceries, amount: 20 },
			{ op: 'cover', categoryId: ids.Groceries }
		]);

		expect(answer.results.map((result) => result.amount)).toEqual([1_000, 200, 20, 30]);
		const budget = await budgetOf(t);
		expect(budget.named('Rent')).toMatchObject({ assigned: 1_200, available: 1_200 });
		expect(budget.named('Groceries')).toMatchObject({ assigned: 50, available: 0 });
	});

	test("counts Ready to Assign as of the owner's today", async () => {
		const { t, ids } = await household();
		const setVacation = [{ op: 'setAssigned', categoryId: ids.Vacation, amount: 2_600 }];
		const before = await budgetJson(t, MONTH_END);

		const beforePayday = await assign(t, setVacation, MID_MONTH);

		expect(beforePayday.status).toBe(400);
		expect(await beforePayday.text()).toBe(
			'Ready to Assign would be −$100.00, $100.00 short. Nothing changed.'
		);
		expect(await budgetJson(t, MONTH_END)).toEqual(before);

		ownersDateIs(MONTH_END);
		const answer = await assigned(t, setVacation, MONTH_END);

		expect(answer.readyToAssign).toBe(400);
		expect((await budgetOf(t, MONTH_END)).named('Vacation').assigned).toBe(2_600);
	});
});

describe("the owner's today", () => {
	test('refuses a today after the owner’s date, such as payday, and changes nothing', async () => {
		const { t, ids } = await household();
		const assignmentsBefore = await t.run(async (ctx) => ctx.db.query('assignments').collect());

		const response = await assign(
			t,
			[{ op: 'setAssigned', categoryId: ids.Vacation, amount: 2_600 }],
			'2026-08-20'
		);

		expect(response.status).toBe(400);
		expect(await response.text()).toBe("today must be the owner's local date.");
		expect(await t.run(async (ctx) => ctx.db.query('assignments').collect())).toEqual(
			assignmentsBefore
		);
	});
});

describe('the Overspending guardrail', () => {
	const overassign = async ({ owner, ids }: Household) => {
		await owner.mutation(api.budget.setAssigned, {
			month: '2026-08',
			categoryId: ids.Vacation,
			amount: 260_000
		});
	};

	test.each<
		[string, ((h: Household) => Promise<void>) | null, (h: Household) => unknown[], string]
	>([
		[
			'takes Ready to Assign below $0',
			null,
			({ ids }) => [
				{ op: 'cover', categoryId: ids.Dining },
				{ op: 'setAssigned', categoryId: ids.Vacation, amount: 2_470.01 }
			],
			'Ready to Assign would be −$0.01, $0.01 short.'
		],
		[
			'takes a negative Ready to Assign further below $0',
			overassign,
			({ ids }) => [
				{ op: 'cover', categoryId: ids.Dining, fromCategoryId: ids['Emergency Fund'] },
				{ op: 'setAssigned', categoryId: ids.Rent, amount: 10 }
			],
			'Ready to Assign would be −$110.00, $10.00 short.'
		],
		[
			"takes a changed Category's Available below $0",
			null,
			({ ids }) => [
				{ op: 'cover', categoryId: ids.Groceries, fromCategoryId: ids['Emergency Fund'] },
				{
					op: 'moveMoney',
					fromCategoryId: ids['Emergency Fund'],
					toCategoryId: ids.Vacation,
					amount: 450.01
				}
			],
			'Emergency Fund would have −$0.01 Available, $0.01 short.'
		],
		[
			"takes a changed Category's negative Available further below $0",
			null,
			({ ids }) => [
				{ op: 'setAssigned', categoryId: ids.Vacation, amount: 10 },
				{ op: 'moveMoney', fromCategoryId: ids.Groceries, toCategoryId: ids.Vacation, amount: 10 }
			],
			'Groceries would have −$60.00 Available, $10.00 short.'
		]
	])('refuses a batch that %s and changes nothing', async (_, setup, operations, message) => {
		const ids = await household();
		await setup?.(ids);
		const before = await budgetJson(ids.t);

		const response = await assign(ids.t, operations(ids));

		expect(response.status).toBe(400);
		expect(response.headers.get('content-type')).toBe('text/plain');
		expect(await response.text()).toBe(`${message} Nothing changed.`);
		expect(await budgetJson(ids.t)).toEqual(before);
	});

	test('refuses a move in an earlier month that overspends a later month, naming it', async () => {
		const { t, owner, accounts, ids } = await household();
		await owner.mutation(api.budget.setAssigned, {
			month: '2026-08',
			categoryId: ids.Groceries,
			amount: 20_000
		});
		await owner.mutation(api.transactions.create, {
			accountId: accounts.Checking,
			date: '2026-09-10',
			amount: -10_000,
			payee: 'Sample Payee',
			categoryId: ids.Groceries,
			memo: ''
		});
		const september = '2026-09-15';
		ownersDateIs(september);
		const move = (amount: number) => [
			{ op: 'moveMoney', fromCategoryId: ids.Groceries, toCategoryId: ids.Vacation, amount }
		];
		const assignmentsBefore = await t.run(async (ctx) => ctx.db.query('assignments').collect());

		const response = await assign(t, move(60), september);

		expect(response.status).toBe(400);
		expect(await response.text()).toBe(
			'Groceries would have −$10.00 Available in 2026-09, $10.00 short. Nothing changed.'
		);
		expect(await t.run(async (ctx) => ctx.db.query('assignments').collect())).toEqual(
			assignmentsBefore
		);

		const answer = await assigned(t, move(50), september);

		expect(answer.updatedCategories).toContainEqual({
			categoryId: ids.Groceries,
			assigned: 150,
			available: 100
		});
	});

	interface Money {
		assigned: number;
		available: number;
	}
	test.each<[string, (h: Household) => unknown[], number, Record<string, Money>]>([
		[
			'moves money between Categories',
			({ ids }) => [
				{
					op: 'moveMoney',
					fromCategoryId: ids['Emergency Fund'],
					toCategoryId: ids.Rent,
					amount: 10
				}
			],
			-100,
			{
				'Emergency Fund': { assigned: 490, available: 490 },
				Rent: { assigned: 10, available: 10 }
			}
		],
		[
			'brings Ready to Assign closer to $0',
			({ ids }) => [{ op: 'setAssigned', categoryId: ids.Vacation, amount: 2_550 }],
			-50,
			{ Vacation: { assigned: 2_550, available: 2_550 } }
		]
	])(
		'accepts a batch that %s while Ready to Assign is negative',
		async (_, operations, readyToAssign, categories) => {
			const ids = await household();
			await overassign(ids);

			const answer = await assigned(ids.t, operations(ids));

			expect(answer.readyToAssign).toBe(readyToAssign);
			const budget = await budgetOf(ids.t);
			expect(budget.readyToAssign).toBe(readyToAssign);
			for (const [name, money] of Object.entries(categories)) {
				expect(budget.named(name), name).toMatchObject(money);
			}
		}
	);
});

describe('the stored Assigned limit', () => {
	test('refuses a move that takes a Category past $10 billion, naming the operation', async () => {
		const ids = await household();
		await ids.owner.mutation(api.budget.setAssigned, {
			month: '2026-08',
			categoryId: ids.ids.Vacation,
			amount: 1_000_000_000_000
		});
		const before = await budgetJson(ids.t);

		const response = await assign(ids.t, [
			{
				op: 'moveMoney',
				fromCategoryId: ids.ids['Emergency Fund'],
				toCategoryId: ids.ids.Vacation,
				amount: 1
			}
		]);

		expect(response.status).toBe(400);
		expect(await response.text()).toBe(
			"operations[0] would take Vacation's Assigned past $10 billion. Nothing changed."
		);
		expect(await budgetJson(ids.t)).toEqual(before);
	});
});

describe('a refused assign request', () => {
	const body = (operations: unknown[], fields: Record<string, unknown> = {}) =>
		JSON.stringify({ month: '2026-08', today: MID_MONTH, operations, ...fields });
	const setVacation = ({ ids }: Household) => ({
		op: 'setAssigned',
		categoryId: ids.Vacation,
		amount: 10
	});

	test.each<[string, (h: Household) => string, string]>([
		['a body that is not JSON', () => '{"month": ', 'The request body must be JSON.'],
		[
			'an unknown request field',
			(h) => body([setVacation(h)], { dryRun: true }),
			'The request has unknown field dryRun.'
		],
		[
			'a month that is not YYYY-MM',
			(h) => body([setVacation(h)], { month: '2026-8' }),
			'month must be YYYY-MM'
		],
		[
			'a month before the cutover',
			(h) => body([setVacation(h)], { month: '2026-07' }),
			'Budge starts in the cutover month.'
		],
		[
			'a today that is not a date',
			(h) => body([setVacation(h)], { today: '2026-02-30' }),
			"today must be the owner's local date as YYYY-MM-DD."
		],
		['no operations', () => body([]), 'operations must list 1 to 100 operations.'],
		[
			'more than 100 operations',
			(h) => body(Array.from({ length: 101 }, () => setVacation(h))),
			'operations must list 1 to 100 operations.'
		],
		[
			'an unknown op',
			({ ids }) => body([{ op: 'assign', categoryId: ids.Vacation, amount: 10 }]),
			'operations[0].op must be one of setAssigned, moveMoney, cover, assignNeeded.'
		],
		[
			'an unknown operation field',
			(h) => body([{ ...setVacation(h), note: 'x' }]),
			'operations[0] has unknown field note.'
		],
		[
			'a fraction of a cent',
			(h) => body([{ ...setVacation(h), amount: 10.005 }]),
			'operations[0].amount must be whole cents.'
		],
		[
			'an amount in text',
			(h) => body([{ ...setVacation(h), amount: '10' }]),
			'operations[0].amount must be a dollar amount.'
		],
		[
			'a move of $0',
			({ ids }) =>
				body([
					{ op: 'moveMoney', fromCategoryId: ids.Rent, toCategoryId: ids.Vacation, amount: 0 }
				]),
			'operations[0].amount must be above 0 dollars.'
		],
		[
			'a move into the same Category',
			({ ids }) =>
				body([{ op: 'moveMoney', fromCategoryId: ids.Rent, toCategoryId: ids.Rent, amount: 5 }]),
			'operations[0] moves money from a Category into itself.'
		],
		[
			'a cover from the same Category',
			({ ids }) =>
				body([{ op: 'cover', categoryId: ids.Groceries, fromCategoryId: ids.Groceries }]),
			'operations[0] covers a Category from itself.'
		],
		[
			'an ID that names no Category',
			({ accounts }) => body([{ op: 'setAssigned', categoryId: accounts.Checking, amount: 10 }]),
			'operations[0].categoryId names no Category.'
		],
		[
			'Ready to Assign',
			({ readyToAssignId }) => body([{ op: 'assignNeeded', categoryId: readyToAssignId }]),
			'operations[0].categoryId names Ready to Assign, which takes no Assigned.'
		],
		[
			'a later operation naming no Category',
			(h) =>
				body([
					setVacation(h),
					{ op: 'cover', categoryId: h.ids.Dining, fromCategoryId: 'not-an-id' }
				]),
			'operations[1].fromCategoryId names no Category.'
		]
	])('refuses %s and changes nothing', async (_, request, message) => {
		const ids = await household();
		const before = await budgetJson(ids.t);

		const response = await agentPostText(ids.t, '/agent/budget/assign', request(ids));

		expect(response.status).toBe(400);
		expect(response.headers.get('content-type')).toBe('text/plain');
		expect(await response.text()).toContain(message);
		expect(await budgetJson(ids.t)).toEqual(before);
	});

	test('refuses an amount of 1e-324, which JSON reads as 0, and keeps the $20 Assigned', async () => {
		const ids = await household();
		await ids.owner.mutation(api.budget.setAssigned, {
			month: '2026-08',
			categoryId: ids.ids.Vacation,
			amount: 2_000
		});
		const before = await budgetJson(ids.t);

		const response = await agentPostText(
			ids.t,
			'/agent/budget/assign',
			`{"month":"2026-08","today":"${MID_MONTH}","operations":[{"op":"setAssigned","categoryId":"${ids.ids.Vacation}","amount":1e-324}]}`
		);

		expect(response.status).toBe(400);
		expect(await response.text()).toBe('The request body number 1e-324 cannot be read exactly.');
		expect(await budgetJson(ids.t)).toEqual(before);
		expect((await budgetOf(ids.t)).named('Vacation').assigned).toBe(20);
	});

	test('refuses a body over 64 KiB with 413 before changing anything', async () => {
		const ids = await household();
		const before = await budgetJson(ids.t);

		const response = await agentPostText(
			ids.t,
			'/agent/budget/assign',
			body([setVacation(ids)]) + ' '.repeat(65_536)
		);

		expect(response.status).toBe(413);
		expect(await response.text()).toContain('larger than 64 KiB');
		expect(await budgetJson(ids.t)).toEqual(before);
	});

	test('refuses a request without the Agent Key', async () => {
		const ids = await household();
		const before = await budgetJson(ids.t);

		const response = await agentPostText(
			ids.t,
			'/agent/budget/assign',
			body([setVacation(ids)]),
			null
		);

		expect(response.status).toBe(401);
		expect(await response.text()).toBe('');
		expect(await budgetJson(ids.t)).toEqual(before);
	});
});
