import { describe, expect, test } from 'vitest';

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

interface BudgetCategory {
	name: string;
	target: { definition: unknown } | null;
}

interface BudgetView {
	groups: { categories: BudgetCategory[] }[];
	hidden: BudgetCategory[];
}

async function targetsOf(t: Backend) {
	const response = await agentGet(t, '/agent/budget?month=2026-08&today=2026-08-15');
	expect(response.status).toBe(200);
	const { groups, hidden } = (await response.json()) as BudgetView;
	return Object.fromEntries(
		[...groups.flatMap((group) => group.categories), ...hidden].map(({ name, target }) => [
			name,
			target?.definition ?? null
		])
	);
}

function send(t: Backend, targets: unknown[]) {
	return agentPost(t, '/agent/targets', { targets });
}

async function household() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 100_000] },
		groups: { Bills: ['Rent', 'Gas', 'Retired'], Savings: ['Emergency Fund'], Archive: ['Gym'] }
	});
	const { owner, groups, categories } = backend;
	for (const categoryId of [categories.Retired, categories.Gym]) {
		await owner.mutation(api.categories.setTarget, {
			categoryId,
			target: { kind: 'monthly', amount: 4_000, mode: 'refill' }
		});
	}
	await owner.mutation(api.categories.setTarget, {
		categoryId: categories.Rent,
		target: { kind: 'monthly', amount: 150_000, mode: 'refill' }
	});
	await owner.mutation(api.categories.setHidden, { categoryId: categories.Retired, hidden: true });
	await owner.mutation(api.categories.setGroupHidden, { groupId: groups.Archive, hidden: true });
	return backend;
}

type Household = Awaited<ReturnType<typeof household>>;

describe('setting Targets through the agent', () => {
	test('sets, replaces, and clears Targets in dollars', async () => {
		const { t, categories } = await household();

		const response = await send(t, [
			{
				categoryId: categories.Rent,
				target: { kind: 'monthly', amount: 1_200, mode: 'refill', dueDay: 1 }
			},
			{ categoryId: categories.Gas, target: { kind: 'monthly', amount: 19.99, mode: 'setAside' } },
			{
				categoryId: categories['Emergency Fund'],
				target: { kind: 'byDate', amount: 2_500, firstDate: '2027-06-01' }
			}
		]);

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json');
		const rent = { kind: 'monthly', amount: 1_200, mode: 'refill', dueDay: 1 };
		const gas = { kind: 'monthly', amount: 19.99, mode: 'setAside' };
		const emergency = { kind: 'byDate', amount: 2_500, firstDate: '2027-06-01' };
		expect(await response.json()).toEqual({
			targets: [
				{ categoryId: categories.Rent, target: rent },
				{ categoryId: categories.Gas, target: gas },
				{ categoryId: categories['Emergency Fund'], target: emergency }
			]
		});
		expect(await targetsOf(t)).toMatchObject({ Rent: rent, Gas: gas, 'Emergency Fund': emergency });

		const repeating = { kind: 'byDate', amount: 0.29, firstDate: '2026-12-15', everyMonths: 12 };
		const replaced = await send(t, [
			{ categoryId: categories.Rent, target: repeating },
			{ categoryId: categories.Gas, target: null }
		]);

		expect(replaced.status).toBe(200);
		expect(await targetsOf(t)).toMatchObject({
			Rent: repeating,
			Gas: null,
			'Emergency Fund': emergency
		});
	});

	test.each([
		['a hidden Category', 'Retired', 'names a hidden Category.'],
		['a Category in a hidden Group', 'Gym', 'names a Category in a hidden Group.']
	] as const)('refuses a new Target on %s but clears its Target', async (_, hidden, message) => {
		const { t, categories } = await household();
		const categoryId = categories[hidden];
		const before = await targetsOf(t);

		const refused = await send(t, [
			{ categoryId, target: { kind: 'monthly', amount: 50, mode: 'refill' } }
		]);

		expect(refused.status).toBe(400);
		expect(await refused.text()).toBe(`targets[0].categoryId ${message}`);
		expect(await targetsOf(t)).toEqual(before);

		const cleared = await send(t, [{ categoryId, target: null }]);

		expect(cleared.status).toBe(200);
		expect(await cleared.json()).toEqual({ targets: [{ categoryId, target: null }] });
		expect(await targetsOf(t)).toEqual({ ...before, [hidden]: null });
	});

	test('keeps none of the earlier items when a later item is refused', async () => {
		const { t, categories } = await household();
		const before = await targetsOf(t);

		const response = await send(t, [
			{ categoryId: categories.Rent, target: null },
			{ categoryId: categories.Gas, target: { kind: 'monthly', amount: 80, mode: 'refill' } },
			{ categoryId: categories.Retired, target: null },
			{ categoryId: categories.Gym, target: { kind: 'monthly', amount: 30, mode: 'refill' } }
		]);

		expect(response.status).toBe(400);
		expect(await response.text()).toBe('targets[3].categoryId names a Category in a hidden Group.');
		expect(await targetsOf(t)).toEqual(before);
	});
});

const monthly = (amount: unknown) => ({ kind: 'monthly', amount, mode: 'refill' });

describe('a refused Target batch', () => {
	const body = (...targets: unknown[]) => JSON.stringify({ targets });
	const many = (rent: Id<'categories'>, count: number) =>
		body(...Array.from({ length: count }, () => ({ categoryId: rent, target: null })));

	test.each<[string, (ids: Household) => string, string]>([
		['a body that is not JSON', () => '{"targets": ', 'The request body must be JSON.'],
		[
			'an unknown request field',
			({ categories }) =>
				JSON.stringify({ targets: [{ categoryId: categories.Rent, target: null }], dryRun: true }),
			'The request has unknown field dryRun.'
		],
		['no targets', () => body(), 'targets must list 1 to 50 Categories.'],
		[
			'more than 50 targets',
			({ categories }) => many(categories.Rent, 51),
			'targets must list 1 to 50 Categories.'
		],
		[
			'an unknown item field',
			({ categories }) => body({ categoryId: categories.Rent, target: null, note: 'x' }),
			'targets[0] has unknown field note.'
		],
		[
			'a missing target',
			({ categories }) => body({ categoryId: categories.Rent }),
			'targets[0].target must be a Target or null.'
		],
		[
			'an unknown Target field',
			({ categories }) =>
				body({ categoryId: categories.Rent, target: { ...monthly(10), everyMonths: 2 } }),
			'targets[0].target has unknown field everyMonths.'
		],
		[
			'an unknown kind',
			({ categories }) => body({ categoryId: categories.Rent, target: { kind: 'weekly' } }),
			'targets[0].target.kind must be one of monthly, byDate.'
		],
		[
			'an unknown mode',
			({ categories }) =>
				body({ categoryId: categories.Rent, target: { ...monthly(10), mode: 'topUp' } }),
			'targets[0].target.mode must be one of refill, setAside.'
		],
		[
			'a fraction of a cent',
			({ categories }) => body({ categoryId: categories.Rent, target: monthly(10.005) }),
			'targets[0].target.amount must be whole cents.'
		],
		[
			'an amount of zero',
			({ categories }) => body({ categoryId: categories.Rent, target: monthly(0) }),
			'targets[0].target.amount must be above 0 dollars.'
		],
		[
			'a negative amount',
			({ categories }) => body({ categoryId: categories.Rent, target: monthly(-25) }),
			'targets[0].target.amount must be above 0 dollars.'
		],
		[
			'an amount past the limit',
			({ categories }) => body({ categoryId: categories.Rent, target: monthly(10_000_000_000.01) }),
			'targets[0].target.amount must be from -10000000000 to 10000000000 dollars.'
		],
		[
			'an amount in text',
			({ categories }) => body({ categoryId: categories.Rent, target: monthly('25') }),
			'targets[0].target.amount must be a dollar amount.'
		],
		[
			'a due day past 31',
			({ categories }) =>
				body({ categoryId: categories.Rent, target: { ...monthly(10), dueDay: 32 } }),
			'targets[0].target: Pick a due day from 1 to 31.'
		],
		[
			'a date that does not exist',
			({ categories }) =>
				body({
					categoryId: categories.Rent,
					target: { kind: 'byDate', amount: 10, firstDate: '2027-02-30' }
				}),
			'targets[0].target: Pick a date.'
		],
		[
			'a repeat past 120 months',
			({ categories }) =>
				body({
					categoryId: categories.Rent,
					target: { kind: 'byDate', amount: 10, firstDate: '2027-02-03', everyMonths: 121 }
				}),
			'targets[0].target: Repeat every 1 to 120 months.'
		],
		[
			'text that is not a Category ID',
			() => body({ categoryId: 'not-an-id', target: null }),
			'targets[0].categoryId names no Category.'
		],
		[
			'Ready to Assign',
			({ readyToAssignId }) => body({ categoryId: readyToAssignId, target: monthly(10) }),
			'targets[0].categoryId names a Category Budge manages.'
		],
		[
			'a Category listed twice',
			({ categories }) =>
				body(
					{ categoryId: categories.Rent, target: monthly(10) },
					{ categoryId: categories.Rent, target: null }
				),
			'targets[1].categoryId names a Category listed earlier.'
		]
	])('refuses %s and changes nothing', async (_, request, message) => {
		const ids = await household();
		const before = await targetsOf(ids.t);

		const response = await agentPostText(ids.t, '/agent/targets', request(ids));

		expect(response.status).toBe(400);
		expect(response.headers.get('content-type')).toBe('text/plain');
		expect(await response.text()).toContain(message);
		expect(await targetsOf(ids.t)).toEqual(before);
	});

	test('refuses a body over 64 KiB with 413 before changing anything', async () => {
		const { t, categories } = await household();
		const before = await targetsOf(t);

		const response = await agentPostText(
			t,
			'/agent/targets',
			body({ categoryId: categories.Rent, target: null }) + ' '.repeat(65_536)
		);

		expect(response.status).toBe(413);
		expect(await response.text()).toContain('larger than 64 KiB');
		expect(await targetsOf(t)).toEqual(before);
	});

	test('refuses a request without the Agent Key', async () => {
		const { t, categories } = await household();
		const before = await targetsOf(t);

		const response = await agentPostText(
			t,
			'/agent/targets',
			body({ categoryId: categories.Rent, target: null }),
			'agent-key-other-not-real'
		);

		expect(response.status).toBe(401);
		expect(await response.text()).toBe('');
		expect(await targetsOf(t)).toEqual(before);
	});
});
