import { convexTest } from 'convex-test';
import { assert, describe, expect, test } from 'vitest';

import { api } from '../_generated/api';
import schema from '../schema';
import {
	agentGet,
	agentPostText,
	modules,
	newBackend,
	startBudget,
	useAgentKey,
	useOwnerEnv,
	type Backend
} from '../test.helper';

useOwnerEnv();
useAgentKey();

interface Tree {
	readyToAssignId: string | null;
	groups: {
		id: string;
		name: string;
		hidden: boolean;
		position: number;
		categories: { id: string; name: string; hidden: boolean; position: number }[];
	}[];
}

interface Managed extends Tree {
	created: { groups: { id: string; name: string }[]; categories: { id: string; name: string }[] };
}

function post(t: Backend, text: string, key?: string | null) {
	return agentPostText(t, '/agent/categories', text, key);
}

function send(t: Backend, operations: unknown[]) {
	return post(t, JSON.stringify({ operations }));
}

async function manage(t: Backend, operations: unknown[]) {
	const response = await send(t, operations);
	expect(response.status, await response.clone().text()).toBe(200);
	return (await response.json()) as Managed;
}

async function treeOf(t: Backend) {
	const response = await agentGet(t, '/agent/categories');
	expect(response.status).toBe(200);
	return (await response.json()) as Tree;
}

async function systemRows(t: Backend) {
	return await t.run(async (ctx) => ({
		groups: (await ctx.db.query('categoryGroups').collect()).filter((g) => g.kind !== 'normal'),
		categories: (await ctx.db.query('categories').collect()).filter((c) => c.kind !== 'normal')
	}));
}

async function budgetRows(t: Backend) {
	return await t.run(async (ctx) => ({
		assignments: await ctx.db.query('assignments').collect(),
		monthlyTotals: await ctx.db.query('monthlyTotals').collect(),
		transactions: await ctx.db.query('transactions').collect()
	}));
}

type Outline = [group: string, hidden: boolean, categories: [name: string, hidden: boolean][]][];

function outline({ groups }: Tree): Outline {
	return groups.map((group) => [
		group.name,
		group.hidden,
		group.categories.map((category) => [category.name, category.hidden])
	]);
}

async function categoryOfTransaction(t: Backend, payee: string) {
	const response = await agentGet(t, '/agent/transactions');
	const { transactions } = (await response.json()) as {
		transactions: { payee: string | null; category: { id: string; name: string } | null }[];
	};
	return transactions.find((row) => row.payee === payee)?.category;
}

async function household() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 100_000], Visa: ['creditCard', 0] },
		groups: { Everyday: ['Groceries', 'Dining'], Old: ['Retired'] }
	});
	const { t, owner, accounts, categories, readyToAssignId } = backend;
	await owner.mutation(api.transactions.functions.create, {
		accountId: accounts.Checking,
		date: '2026-08-10',
		amount: -4_200,
		payee: 'Corner Grocer',
		categoryId: categories.Groceries,
		memo: ''
	});
	const system = await t.run(async (ctx) => {
		const readyToAssign = await ctx.db.get('categories', readyToAssignId);
		const payment = await ctx.db
			.query('categories')
			.withIndex('by_account', (q) => q.eq('accountId', accounts.Visa))
			.unique();
		assert(readyToAssign !== null && payment !== null);
		return {
			readyToAssignGroup: readyToAssign.groupId,
			payment: payment._id,
			paymentGroup: payment.groupId
		};
	});
	return { ...backend, system };
}

async function crowdedBudget() {
	const t = convexTest({ schema, modules, transactionLimits: true });
	const crowded = await t.run(async (ctx) => {
		const readyToAssignGroup = await ctx.db.insert('categoryGroups', {
			name: 'Ready to Assign',
			position: -1,
			kind: 'readyToAssign'
		});
		await ctx.db.insert('categories', {
			groupId: readyToAssignGroup,
			name: 'Ready to Assign',
			position: 0,
			kind: 'readyToAssign'
		});
		const groupId = await ctx.db.insert('categoryGroups', {
			name: 'Everything',
			position: 0,
			kind: 'normal'
		});
		const categoryIds = [];
		for (let position = 0; position < 650; position++) {
			categoryIds.push(
				await ctx.db.insert('categories', {
					groupId,
					name: `Existing ${String(position)}`,
					position,
					kind: 'normal'
				})
			);
		}
		return { groupId, categoryIds };
	});
	return { t, ...crowded };
}

type Household = Awaited<ReturnType<typeof household>>;

describe('managing Categories through the agent', () => {
	test('creates a Group and a Category with no Transactions, starting Ready to Assign on an empty budget', async () => {
		const { t } = newBackend();
		expect((await treeOf(t)).readyToAssignId).toBeNull();

		const managed = await manage(t, [
			{ op: 'createGroup', name: '  Savings & Investing ' },
			{ op: 'createCategory', name: 'Emergency Fund', newGroup: 'savings & investing' }
		]);

		const [group] = managed.created.groups;
		const [category] = managed.created.categories;
		assert(group !== undefined && category !== undefined);
		expect(managed).toEqual({
			created: {
				groups: [{ id: group.id, name: 'Savings & Investing' }],
				categories: [{ id: category.id, name: 'Emergency Fund' }]
			},
			readyToAssignId: expect.any(String) as unknown,
			groups: [
				{
					id: group.id,
					name: 'Savings & Investing',
					hidden: false,
					position: 0,
					categories: [{ id: category.id, name: 'Emergency Fund', hidden: false, position: 0 }]
				}
			]
		});
		expect(await treeOf(t)).toEqual({
			readyToAssignId: managed.readyToAssignId,
			groups: managed.groups
		});
	});

	test('refuses a new Group named like Ready to Assign on an empty budget and creates nothing', async () => {
		const { t } = newBackend();

		const response = await send(t, [{ op: 'createGroup', name: 'ready to assign' }]);

		expect(response.status).toBe(400);
		expect(await response.text()).toBe(
			"operations[0].name: ready to assign is already a Category Group's name."
		);
		expect(
			await t.run(async (ctx) => ({
				groups: await ctx.db.query('categoryGroups').collect(),
				categories: await ctx.db.query('categories').collect()
			}))
		).toEqual({ groups: [], categories: [] });
	});

	test('renames, moves, hides, and removes existing Groups and Categories by ID', async () => {
		const { t, groups, categories } = await startBudget({
			groups: {
				Bills: ['Rent', 'Power'],
				Everyday: ['Groceries', 'Dining', 'Gas'],
				Fun: ['Games'],
				Old: ['Retired'],
				Spare: []
			}
		});

		await manage(t, [
			{ op: 'renameGroup', groupId: groups.Fun, name: 'Leisure' },
			{ op: 'moveGroup', groupId: groups.Everyday, index: 0 },
			{ op: 'setGroupHidden', groupId: groups.Bills, hidden: true },
			{ op: 'renameCategory', categoryId: categories.Dining, name: 'Eating Out' },
			{ op: 'moveCategory', categoryId: categories.Gas, groupId: groups.Bills },
			{ op: 'moveCategory', categoryId: categories.Groceries, index: 1 },
			{ op: 'setCategoryHidden', categoryId: categories.Games, hidden: true },
			{ op: 'removeGroup', groupId: groups.Old, destinationGroupId: groups.Fun },
			{ op: 'removeGroup', groupId: groups.Spare },
			{ op: 'removeCategory', categoryId: categories.Power, destinationId: categories.Rent }
		]);

		expect(outline(await treeOf(t))).toEqual([
			[
				'Everyday',
				false,
				[
					['Eating Out', false],
					['Groceries', false]
				]
			],
			[
				'Bills',
				true,
				[
					['Rent', false],
					['Gas', false]
				]
			],
			[
				'Leisure',
				false,
				[
					['Games', true],
					['Retired', false]
				]
			]
		]);
	});

	test('names Groups and Categories that earlier operations in the batch created', async () => {
		const { t, groups, categories } = await household();

		const managed = await manage(t, [
			{ op: 'createGroup', name: 'Food' },
			{ op: 'createCategory', name: 'Meals', newGroup: 'food' },
			{ op: 'moveCategory', categoryId: categories.Dining, newGroup: 'FOOD' },
			{ op: 'removeCategory', categoryId: categories.Groceries, destinationNewCategory: 'meals' },
			{ op: 'removeGroup', groupId: groups.Old, destinationNewGroup: 'Food' }
		]);

		expect(outline(managed)).toEqual([
			['Everyday', false, []],
			[
				'Food',
				false,
				[
					['Meals', false],
					['Dining', false],
					['Retired', false]
				]
			]
		]);
		expect(await categoryOfTransaction(t, 'Corner Grocer')).toEqual({
			id: managed.created.categories[0]?.id,
			name: 'Meals'
		});
	});

	test('keeps a Category in place when a move names its own Group without an index', async () => {
		const { t, groups, categories } = await startBudget({
			groups: { Everyday: ['Groceries', 'Dining', 'Gas'] }
		});

		await manage(t, [
			{ op: 'moveCategory', categoryId: categories.Groceries, groupId: groups.Everyday }
		]);

		expect(outline(await treeOf(t))).toEqual([
			[
				'Everyday',
				false,
				[
					['Groceries', false],
					['Dining', false],
					['Gas', false]
				]
			]
		]);
	});

	test('creates 50 Categories in one batch within Convex read limits on a 650-Category budget', async () => {
		const { t, groupId } = await crowdedBudget();

		const managed = await manage(
			t,
			Array.from({ length: 50 }, (_, index) => ({
				op: 'createCategory',
				name: `New ${String(index)}`,
				groupId
			}))
		);

		expect(managed.created.categories).toHaveLength(50);
		expect(managed.groups[0]?.categories).toHaveLength(700);
	});

	test('creates 50 Groups in one batch within Convex read limits on a 600-Group budget, starting Ready to Assign once', async () => {
		const t = convexTest({ schema, modules, transactionLimits: true });
		await t.run(async (ctx) => {
			for (let position = 0; position < 600; position++) {
				await ctx.db.insert('categoryGroups', {
					name: `Existing ${String(position)}`,
					position,
					kind: 'normal'
				});
			}
		});

		const managed = await manage(
			t,
			Array.from({ length: 50 }, (_, index) => ({
				op: 'createGroup',
				name: `New ${String(index)}`
			}))
		);

		const expected = [
			...Array.from({ length: 600 }, (_, index) => `Existing ${String(index)}`),
			...Array.from({ length: 50 }, (_, index) => `New ${String(index)}`)
		];
		expect(managed.created.groups.map((group) => group.name)).toEqual(expected.slice(600));
		expect((await treeOf(t)).groups.map((group) => group.name)).toEqual(expected);
		expect((await systemRows(t)).groups.map((group) => group.kind)).toEqual(['readyToAssign']);
	});

	test('moves 50 Categories in one batch within Convex limits on a 650-Category budget', async () => {
		const { t, categoryIds } = await crowdedBudget();

		const managed = await manage(
			t,
			Array.from({ length: 50 }, (_, index) => ({
				op: 'moveCategory',
				categoryId: categoryIds[600 + index],
				index
			}))
		);

		const lastFifty = Array.from({ length: 50 }, (_, index) => `Existing ${String(600 + index)}`);
		const firstSixHundred = Array.from({ length: 600 }, (_, index) => `Existing ${String(index)}`);
		const expected = [...lastFifty, ...firstSixHundred];
		expect(managed.groups[0]?.categories.map((category) => category.name)).toEqual(expected);
		expect((await treeOf(t)).groups[0]?.categories.map((category) => category.name)).toEqual(
			expected
		);
	});

	test('reuses names that earlier operations in the batch renamed or removed', async () => {
		const { t, groups, categories } = await household();

		await manage(t, [
			{ op: 'renameCategory', categoryId: categories.Dining, name: 'Eating Out' },
			{ op: 'removeCategory', categoryId: categories.Groceries, destinationId: categories.Retired },
			{ op: 'removeGroup', groupId: groups.Old, destinationGroupId: groups.Everyday },
			{ op: 'createGroup', name: 'Old' },
			{ op: 'createCategory', name: 'Dining', groupId: groups.Everyday },
			{ op: 'createCategory', name: 'Groceries', newGroup: 'Old' }
		]);

		expect(outline(await treeOf(t))).toEqual([
			[
				'Everyday',
				false,
				[
					['Eating Out', false],
					['Retired', false],
					['Dining', false]
				]
			],
			['Old', false, [['Groceries', false]]]
		]);
	});

	test('lets a Group or Category change only the case of its own name', async () => {
		const { t, groups, categories } = await household();

		await manage(t, [
			{ op: 'renameGroup', groupId: groups.Everyday, name: 'EVERYDAY' },
			{ op: 'renameCategory', categoryId: categories.Dining, name: 'dining' }
		]);

		expect(outline(await treeOf(t)).map(([name, , members]) => [name, members])).toEqual([
			[
				'EVERYDAY',
				[
					['Groceries', false],
					['dining', false]
				]
			],
			['Old', [['Retired', false]]]
		]);
	});
});

type Case = [string, (ids: Household) => unknown[], string];

const nameClashes: Case[] = [
	[
		'a new Group named like a Group',
		() => [{ op: 'createGroup', name: 'everyday' }],
		"operations[0].name: everyday is already a Category Group's name."
	],
	[
		'a new Group named like a Category',
		() => [{ op: 'createGroup', name: 'GROCERIES' }],
		"operations[0].name: GROCERIES is already a Category's name."
	],
	[
		'a new Group named like Ready to Assign',
		() => [{ op: 'createGroup', name: 'ready to assign' }],
		"is already a Category Group's name."
	],
	[
		'a new Category named like a Category',
		({ groups }) => [{ op: 'createCategory', name: 'dining', groupId: groups.Old }],
		"operations[0].name: dining is already a Category's name."
	],
	[
		'a Group renamed like a Category',
		({ groups }) => [{ op: 'renameGroup', groupId: groups.Old, name: 'Retired' }],
		"Retired is already a Category's name."
	],
	[
		'a Category renamed like a Group',
		({ categories }) => [{ op: 'renameCategory', categoryId: categories.Dining, name: 'OLD' }],
		"OLD is already a Category Group's name."
	],
	[
		'a new Category named like the name an earlier operation gave',
		({ groups, categories }) => [
			{ op: 'renameCategory', categoryId: categories.Dining, name: 'Eating Out' },
			{ op: 'createCategory', name: 'eating out', groupId: groups.Old }
		],
		"operations[1].name: eating out is already a Category's name."
	],
	[
		'a second new Group named like the first',
		() => [
			{ op: 'createGroup', name: 'Fresh' },
			{ op: 'createGroup', name: 'fresh' }
		],
		"operations[1].name: fresh is already a Category Group's name."
	]
];

const systemEdits: Case[] = [
	[
		'renaming the Ready to Assign Group',
		({ system }) => [{ op: 'renameGroup', groupId: system.readyToAssignGroup, name: 'Cash' }],
		'operations[0].groupId names a Group Budge manages.'
	],
	[
		'adding a Category to the Credit Card Payments Group',
		({ system }) => [{ op: 'createCategory', name: 'Extra', groupId: system.paymentGroup }],
		'operations[0].groupId names a Group Budge manages.'
	],
	[
		'hiding Ready to Assign',
		({ readyToAssignId }) => [
			{ op: 'setCategoryHidden', categoryId: readyToAssignId, hidden: true }
		],
		'operations[0].categoryId names a Category Budge manages.'
	],
	[
		'moving a Category into the Credit Card Payments Group',
		({ categories, system }) => [
			{ op: 'moveCategory', categoryId: categories.Dining, groupId: system.paymentGroup }
		],
		'operations[0].groupId names a Group Budge manages.'
	],
	[
		'merging a Category into a Credit Card Payment Category',
		({ categories, system }) => [
			{ op: 'removeCategory', categoryId: categories.Dining, destinationId: system.payment }
		],
		'operations[0].destinationId names a Category Budge manages.'
	]
];

describe('a refused Category batch', () => {
	test.each([...nameClashes, ...systemEdits])(
		'refuses %s and changes nothing',
		async (_, operations, message) => {
			const ids = await household();
			const before = await treeOf(ids.t);
			const systemBefore = await systemRows(ids.t);

			const response = await send(ids.t, operations(ids));

			expect(response.status).toBe(400);
			expect(await response.text()).toContain(message);
			expect(await treeOf(ids.t)).toEqual(before);
			expect(await systemRows(ids.t)).toEqual(systemBefore);
		}
	);

	test.each<[string, (ids: Household) => unknown, string]>([
		[
			'a later Category that an earlier operation removed',
			({ categories }) => ({
				op: 'setCategoryHidden',
				categoryId: categories.Groceries,
				hidden: true
			}),
			'operations[4].categoryId names no Category.'
		],
		[
			'a later Group removal that leaves Categories without a Group',
			({ groups }) => ({ op: 'removeGroup', groupId: groups.Everyday }),
			'operations[4] needs destinationGroupId or destinationNewGroup: it has Categories.'
		]
	])('keeps none of the earlier writes when it fails at %s', async (_, failing, message) => {
		const ids = await household();
		const { t, owner, groups, categories } = ids;
		await owner.mutation(api.budget.functions.setAssigned, {
			month: '2026-08',
			categoryId: categories.Groceries,
			amount: 15_000
		});
		const before = await treeOf(t);
		const rowsBefore = await budgetRows(t);

		const response = await send(t, [
			{ op: 'createGroup', name: 'Fresh' },
			{ op: 'createCategory', name: 'Sprouts', newGroup: 'Fresh' },
			{ op: 'removeCategory', categoryId: categories.Groceries, destinationId: categories.Dining },
			{ op: 'moveGroup', groupId: groups.Old, index: 0 },
			failing(ids)
		]);

		expect(response.status).toBe(400);
		expect(response.headers.get('content-type')).toBe('text/plain');
		expect(await response.text()).toBe(message);
		expect(await treeOf(t)).toEqual(before);
		expect(await budgetRows(t)).toEqual(rowsBefore);
		expect(rowsBefore.assignments).toEqual([
			expect.objectContaining({ categoryId: categories.Groceries, amount: 15_000 })
		]);
	});
});

describe('a malformed Category batch', () => {
	const operations = (...items: unknown[]) => JSON.stringify({ operations: items });
	const many = (count: number) =>
		operations(
			...Array.from({ length: count }, (_, i) => ({ op: 'createGroup', name: `G${String(i)}` }))
		);
	type Ids = Pick<Household, 'groups' | 'categories'>;

	test.each<[string, (ids: Ids) => string, string]>([
		['a body that is not JSON', () => '{"operations": ', 'The request body must be JSON.'],
		['a body that is a list', () => '[]', 'The request must be a JSON object.'],
		[
			'an unknown field',
			() => JSON.stringify({ operations: [{ op: 'createGroup', name: 'A' }], dryRun: true }),
			'The request has unknown field dryRun.'
		],
		['no operations', () => operations(), 'operations must list 1 to 50 operations.'],
		['missing operations', () => '{}', 'operations must list 1 to 50 operations.'],
		['more than 50 operations', () => many(51), 'operations must list 1 to 50 operations.'],
		['an operation that is not an object', () => operations('x'), 'operations[0] must be a JSON'],
		[
			'an unknown op',
			() => operations({ op: 'deleteAll' }),
			'operations[0].op must be one of createGroup, renameGroup,'
		],
		[
			'a field another op takes',
			() => operations({ op: 'createGroup', name: 'A', hidden: true }),
			'operations[0] has unknown field hidden.'
		],
		[
			'a blank name',
			() => operations({ op: 'createGroup', name: ' ' }),
			'operations[0].name must be non-empty text.'
		],
		[
			'a negative index',
			({ groups }) => operations({ op: 'moveGroup', groupId: groups.Old, index: -1 }),
			'operations[0].index must be a position counting from 0.'
		],
		[
			'a fractional index',
			({ categories }) =>
				operations({ op: 'moveCategory', categoryId: categories.Dining, index: 0.5 }),
			'operations[0].index must be a position counting from 0.'
		],
		[
			'hidden that is not a boolean',
			({ groups }) => operations({ op: 'setGroupHidden', groupId: groups.Old, hidden: 'yes' }),
			'operations[0].hidden must be true or false.'
		],
		[
			'a new Category with both groupId and newGroup',
			({ groups }) =>
				operations({ op: 'createCategory', name: 'A', groupId: groups.Old, newGroup: 'Old' }),
			'operations[0] needs exactly one of groupId or newGroup.'
		],
		[
			'a new Category with no Group',
			() => operations({ op: 'createCategory', name: 'A' }),
			'operations[0] needs exactly one of groupId or newGroup.'
		],
		[
			'a Group removal with two destinations',
			({ groups }) =>
				operations({
					op: 'removeGroup',
					groupId: groups.Old,
					destinationGroupId: groups.Everyday,
					destinationNewGroup: 'Everyday'
				}),
			'operations[0] needs exactly one of destinationGroupId or destinationNewGroup.'
		],
		[
			'a Group removal into itself',
			({ groups }) =>
				operations({ op: 'removeGroup', groupId: groups.Old, destinationGroupId: groups.Old }),
			"operations[0] moves the Group's Categories into itself."
		],
		[
			'a Category removal with no destination',
			({ categories }) => operations({ op: 'removeCategory', categoryId: categories.Dining }),
			'operations[0] needs exactly one of destinationId or destinationNewCategory.'
		],
		[
			'a Category move with no Group or index',
			({ categories }) => operations({ op: 'moveCategory', categoryId: categories.Dining }),
			'operations[0] needs groupId, newGroup, or index.'
		],
		[
			'text that is not an ID',
			() => operations({ op: 'renameGroup', groupId: 'not-an-id', name: 'A' }),
			'operations[0].groupId names no Category Group.'
		],
		[
			'a Category ID where a Group ID belongs',
			({ categories }) =>
				operations({ op: 'setGroupHidden', groupId: categories.Dining, hidden: true }),
			'operations[0].groupId names no Category Group.'
		],
		[
			'a newGroup no earlier operation created',
			() => operations({ op: 'createCategory', name: 'A', newGroup: 'Old' }),
			'operations[0].newGroup names no Group an earlier operation created.'
		],
		[
			'a destinationNewCategory no earlier operation created',
			({ categories }) =>
				operations({
					op: 'removeCategory',
					categoryId: categories.Dining,
					destinationNewCategory: 'Groceries'
				}),
			'operations[0].destinationNewCategory names no Category an earlier operation created.'
		],
		[
			'a Category merged into itself',
			({ categories }) =>
				operations({
					op: 'removeCategory',
					categoryId: categories.Dining,
					destinationId: categories.Dining
				}),
			'operations[0] merges the Category into itself.'
		]
	])('refuses %s with a plain message', async (_, body, message) => {
		const ids = await household();
		const before = await treeOf(ids.t);

		const response = await post(ids.t, body(ids));

		expect(response.status).toBe(400);
		expect(response.headers.get('content-type')).toBe('text/plain');
		expect(await response.text()).toContain(message);
		expect(await treeOf(ids.t)).toEqual(before);
	});

	test('refuses a body over 64 KiB with 413 before changing anything', async () => {
		const { t } = await household();
		const before = await treeOf(t);

		const response = await post(
			t,
			operations({ op: 'createGroup', name: 'A' }) + ' '.repeat(65_536)
		);

		expect(response.status).toBe(413);
		expect(await response.text()).toContain('larger than 64 KiB');
		expect(await treeOf(t)).toEqual(before);
	});

	test('refuses a request without the Agent Key', async () => {
		const { t } = await household();

		const response = await post(t, operations({ op: 'createGroup', name: 'A' }), null);

		expect(response.status).toBe(401);
		expect(await response.text()).toBe('');
		expect(outline(await treeOf(t)).map(([name]) => name)).toEqual(['Everyday', 'Old']);
	});
});
