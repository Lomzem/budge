import { v, type Infer } from 'convex/values';

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { moveCategoryAssignments } from '../budget/model';
import { publicError } from '../shared/errors';
import { recategorizeTransactions } from '../transactions/ledger';

export async function readReadyToAssign(ctx: QueryCtx): Promise<Doc<'categories'> | null> {
	for await (const group of ctx.db.query('categoryGroups')) {
		if (group.kind !== 'readyToAssign') continue;
		return await ctx.db
			.query('categories')
			.withIndex('by_group_position', (q) => q.eq('groupId', group._id))
			.first();
	}
	return null;
}

const READY_TO_ASSIGN = 'Ready to Assign';

export async function ensureReadyToAssign(ctx: MutationCtx): Promise<Id<'categories'>> {
	const existing = await readReadyToAssign(ctx);
	if (existing !== null) return existing._id;
	const groupId = await ctx.db.insert('categoryGroups', {
		name: READY_TO_ASSIGN,
		position: -1,
		kind: 'readyToAssign'
	});
	return await ctx.db.insert('categories', {
		groupId,
		name: READY_TO_ASSIGN,
		position: 0,
		kind: 'readyToAssign'
	});
}

type NameHolder = Id<'categoryGroups'> | Id<'categories'>;
type NameKind = 'group' | 'category';

export interface CategoryNameIndex {
	clashOf(name: string, self?: NameHolder): string | null;
	add(id: NameHolder, kind: NameKind, name: string): void;
	rename(id: NameHolder, kind: NameKind, oldName: string, newName: string): void;
	remove(id: NameHolder, name: string): void;
}

const RESERVED = 'reserved';

export async function loadNameIndex(ctx: QueryCtx): Promise<CategoryNameIndex> {
	const holdersOf = new Map<string, Map<string, NameKind>>();
	const keyOf = (name: string) => name.toLowerCase();
	const add = (id: string, kind: NameKind, name: string) => {
		const holders = holdersOf.get(keyOf(name)) ?? new Map<string, NameKind>();
		holders.set(id, kind);
		holdersOf.set(keyOf(name), holders);
	};
	const remove = (id: string, name: string) => holdersOf.get(keyOf(name))?.delete(id);

	add(RESERVED, 'group', READY_TO_ASSIGN);
	for await (const group of ctx.db.query('categoryGroups')) add(group._id, 'group', group.name);
	for await (const category of ctx.db.query('categories')) {
		add(category._id, 'category', category.name);
	}

	return {
		clashOf(name, self) {
			const others = [...(holdersOf.get(keyOf(name)) ?? [])].filter(([id]) => id !== self);
			if (others.some(([, kind]) => kind === 'group')) {
				return `${name} is already a Category Group's name.`;
			}
			return others.length > 0 ? `${name} is already a Category's name.` : null;
		},
		add,
		rename(id, kind, oldName, newName) {
			remove(id, oldName);
			add(id, kind, newName);
		},
		remove
	};
}

export async function createPaymentCategory(
	ctx: MutationCtx,
	account: Pick<Doc<'accounts'>, '_id' | 'name'>
): Promise<Id<'categories'>> {
	let groupId: Id<'categoryGroups'> | undefined;
	for await (const group of ctx.db.query('categoryGroups')) {
		if (group.kind === 'creditCardPayments') groupId = group._id;
	}
	groupId ??= await ctx.db.insert('categoryGroups', {
		name: 'Credit Card Payments',
		position: -1,
		kind: 'creditCardPayments'
	});
	const last = await ctx.db
		.query('categories')
		.withIndex('by_group_position', (q) => q.eq('groupId', groupId))
		.order('desc')
		.first();
	return await ctx.db.insert('categories', {
		groupId,
		name: account.name,
		position: (last?.position ?? -1) + 1,
		kind: 'creditCardPayment',
		accountId: account._id
	});
}

export async function readPaymentCategory(
	ctx: QueryCtx,
	accountId: Id<'accounts'>
): Promise<Doc<'categories'> | null> {
	return await ctx.db
		.query('categories')
		.withIndex('by_account', (q) => q.eq('accountId', accountId))
		.unique();
}

export async function requireOwnCategory(
	ctx: QueryCtx,
	categoryId: Id<'categories'>
): Promise<Doc<'categories'>> {
	const category = await ctx.db.get('categories', categoryId);
	if (category === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'category' });
	if (category.kind !== 'normal')
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'system_managed',
			field: 'category',
			message: 'Budge manages that Category.'
		});
	return category;
}

export async function requireOwnGroup(
	ctx: QueryCtx,
	groupId: Id<'categoryGroups'>
): Promise<Doc<'categoryGroups'>> {
	const group = await ctx.db.get('categoryGroups', groupId);
	if (group === null)
		throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'categoryGroup' });
	if (group.kind !== 'normal')
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'system_managed',
			field: 'categoryGroup',
			message: 'Budge manages that group.'
		});
	return group;
}

export async function normalGroup(
	ctx: QueryCtx,
	text: string,
	where: string
): Promise<Doc<'categoryGroups'>> {
	const id = ctx.db.normalizeId('categoryGroups', text);
	const group = id === null ? null : await ctx.db.get('categoryGroups', id);
	if (group === null)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_found',
			field: 'categoryGroup',
			message: `${where} names no Category Group.`
		});
	if (group.kind !== 'normal') {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'system_managed',
			field: 'categoryGroup',
			message: `${where} names a Group Budge manages.`
		});
	}
	return group;
}

export async function normalCategory(
	ctx: QueryCtx,
	text: string,
	where: string
): Promise<Doc<'categories'>> {
	const id = ctx.db.normalizeId('categories', text);
	const category = id === null ? null : await ctx.db.get('categories', id);
	if (category === null)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'not_found',
			field: 'category',
			message: `${where} names no Category.`
		});
	if (category.kind !== 'normal') {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'system_managed',
			field: 'category',
			message: `${where} names a Category Budge manages.`
		});
	}
	return category;
}

export async function insertGroup(ctx: MutationCtx, name: string) {
	await ensureReadyToAssign(ctx);
	let position = 0;
	for await (const group of ctx.db.query('categoryGroups')) {
		position = Math.max(position, group.position + 1);
	}
	return await ctx.db.insert('categoryGroups', { name, position, kind: 'normal' });
}

export async function insertCategory(
	ctx: MutationCtx,
	groupId: Id<'categoryGroups'>,
	name: string
) {
	const last = await ctx.db
		.query('categories')
		.withIndex('by_group_position', (q) => q.eq('groupId', groupId))
		.order('desc')
		.first();
	return await ctx.db.insert('categories', {
		groupId,
		name,
		position: last === null ? 0 : last.position + 1,
		kind: 'normal'
	});
}

export const categoryTree = v.object({
	readyToAssignId: v.union(v.id('categories'), v.null()),
	groups: v.array(
		v.object({
			_id: v.id('categoryGroups'),
			name: v.string(),
			hidden: v.boolean(),
			categories: v.array(
				v.object({ _id: v.id('categories'), name: v.string(), hidden: v.boolean() })
			)
		})
	)
});

export async function readCategoryTree(ctx: QueryCtx): Promise<Infer<typeof categoryTree>> {
	return {
		readyToAssignId: (await readReadyToAssign(ctx))?._id ?? null,
		groups: await Promise.all(
			(await readNormalGroups(ctx)).map(async (group) => ({
				_id: group._id,
				name: group.name,
				hidden: group.hidden === true,
				categories: (await readCategoriesIn(ctx, group._id)).map(({ _id, name, hidden }) => ({
					_id,
					name,
					hidden: hidden === true
				}))
			}))
		)
	};
}

async function readNormalGroups(ctx: QueryCtx): Promise<Doc<'categoryGroups'>[]> {
	const groups = [];
	for await (const group of ctx.db.query('categoryGroups')) {
		if (group.kind === 'normal') groups.push(group);
	}
	return groups.sort((a, b) => a.position - b.position);
}

async function readCategoriesIn(
	ctx: QueryCtx,
	groupId: Id<'categoryGroups'>
): Promise<Doc<'categories'>[]> {
	return await ctx.db
		.query('categories')
		.withIndex('by_group_position', (q) => q.eq('groupId', groupId))
		.collect();
}

export async function moveCategory(
	ctx: MutationCtx,
	{
		categoryId,
		groupId,
		index
	}: {
		categoryId: Id<'categories'>;
		groupId: Id<'categoryGroups'>;
		index?: number | undefined;
	}
) {
	const category = await requireOwnCategory(ctx, categoryId);
	const group = await requireOwnGroup(ctx, groupId);
	if (index === undefined && category.groupId === group._id) return;
	const at = index === undefined ? undefined : requireIndex(index);
	if (category.groupId !== group._id) {
		const oldGroupClosingTheGap = (await readCategoriesIn(ctx, category.groupId)).filter(
			(c) => c._id !== category._id
		);
		await writeCategoryPositions(ctx, category.groupId, oldGroupClosingTheGap);
	}
	const siblings = (await readCategoriesIn(ctx, group._id)).filter((c) => c._id !== category._id);
	siblings.splice(at ?? siblings.length, 0, category);
	await writeCategoryPositions(ctx, group._id, siblings);
}

export async function moveCategoryGroup(
	ctx: MutationCtx,
	{ groupId, index }: { groupId: Id<'categoryGroups'>; index: number }
) {
	const group = await requireOwnGroup(ctx, groupId);
	const at = requireIndex(index);
	const groups = (await readNormalGroups(ctx)).filter((g) => g._id !== group._id);
	groups.splice(at, 0, group);
	await writeGroupPositions(ctx, groups);
}

export async function removeCategoryGroup(
	ctx: MutationCtx,
	{
		groupId,
		destinationGroupId
	}: { groupId: Id<'categoryGroups'>; destinationGroupId?: Id<'categoryGroups'> | undefined }
) {
	const group = await requireOwnGroup(ctx, groupId);
	const categories = await readCategoriesIn(ctx, group._id);
	if (categories.length > 0) {
		if (destinationGroupId === undefined) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'required',
				field: 'categoryGroup',
				message: 'Pick a group to move its Categories to.'
			});
		}
		const destination = await requireOwnGroup(ctx, destinationGroupId);
		if (destination._id === group._id) {
			throw publicError({
				code: 'INVALID_INPUT',
				reason: 'same_destination',
				field: 'categoryGroup',
				message: 'Pick another group to move its Categories to.'
			});
		}
		const siblings = await readCategoriesIn(ctx, destination._id);
		await writeCategoryPositions(ctx, destination._id, [...siblings, ...categories]);
	}
	await ctx.db.delete('categoryGroups', group._id);
	await writeGroupPositions(ctx, await readNormalGroups(ctx));
}

export async function mergeCategory(
	ctx: MutationCtx,
	{ categoryId, destinationId }: { categoryId: Id<'categories'>; destinationId: Id<'categories'> }
) {
	const category = await requireOwnCategory(ctx, categoryId);
	const destination = await requireOwnCategory(ctx, destinationId);
	if (destination._id === category._id) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'same_destination',
			field: 'category',
			message: 'Pick another Category to move its history to.'
		});
	}

	await recategorizeTransactions(ctx, category._id, destination._id);
	await moveCategoryAssignments(ctx, category._id, destination._id);

	await ctx.db.delete('categories', category._id);
}

type GroupId = Id<'categoryGroups'>;
type CategoryId = Id<'categories'>;

export interface SiblingOrder {
	hasCategories(groupId: GroupId): Promise<boolean>;
	createGroup(name: string): Promise<GroupId>;
	moveGroup(groupId: GroupId, index: number): Promise<void>;
	removeGroup(groupId: GroupId, destinationGroupId: GroupId | undefined): Promise<void>;
	createCategory(groupId: GroupId, name: string): Promise<CategoryId>;
	moveCategory(
		category: Doc<'categories'>,
		groupId: GroupId | undefined,
		index: number | undefined
	): Promise<void>;
	dropCategory(category: Doc<'categories'>): Promise<void>;
	save(): Promise<void>;
}

export function siblingOrder(ctx: MutationCtx): SiblingOrder {
	let groups: GroupId[] | undefined;
	let readyToAssignReady = false;
	const savedGroupPosition = new Map<GroupId, number>();
	const membersOf = new Map<GroupId, CategoryId[]>();
	const savedCategory = new Map<CategoryId, { groupId: GroupId; position: number }>();
	const groupNow = new Map<CategoryId, GroupId>();

	const groupOrder = async () => {
		if (groups === undefined) {
			const loaded = await readNormalGroups(ctx);
			for (const group of loaded) savedGroupPosition.set(group._id, group.position);
			groups = loaded.map((group) => group._id);
		}
		return groups;
	};
	const membersIn = async (groupId: GroupId) => {
		let members = membersOf.get(groupId);
		if (members === undefined) {
			const loaded = await readCategoriesIn(ctx, groupId);
			for (const { _id, position } of loaded) {
				savedCategory.set(_id, { groupId, position });
				groupNow.set(_id, groupId);
			}
			members = loaded.map((category) => category._id);
			membersOf.set(groupId, members);
		}
		return members;
	};
	const takeOut = <T>(list: T[], item: T) => {
		const index = list.indexOf(item);
		if (index === -1)
			throw publicError({ code: 'NOT_FOUND', reason: 'not_found', field: 'category' });
		list.splice(index, 1);
	};
	const groupOf = (category: Doc<'categories'>) => groupNow.get(category._id) ?? category.groupId;

	return {
		async hasCategories(groupId) {
			return (await membersIn(groupId)).length > 0;
		},
		async createGroup(name) {
			const order = await groupOrder();
			if (!readyToAssignReady) {
				await ensureReadyToAssign(ctx);
				readyToAssignReady = true;
			}
			const position = order.length;
			const groupId = await ctx.db.insert('categoryGroups', { name, position, kind: 'normal' });
			savedGroupPosition.set(groupId, position);
			order.push(groupId);
			return groupId;
		},
		async moveGroup(groupId, index) {
			const order = await groupOrder();
			takeOut(order, groupId);
			order.splice(index, 0, groupId);
		},
		async removeGroup(groupId, destinationGroupId) {
			const members = await membersIn(groupId);
			if (members.length > 0) {
				if (destinationGroupId === undefined || destinationGroupId === groupId) {
					throw publicError({
						code: 'INVALID_INPUT',
						reason: 'same_destination',
						field: 'categoryGroup',
						message: 'Pick another group to move its Categories to.'
					});
				}
				(await membersIn(destinationGroupId)).push(...members);
				for (const categoryId of members) groupNow.set(categoryId, destinationGroupId);
			}
			membersOf.delete(groupId);
			takeOut(await groupOrder(), groupId);
			await ctx.db.delete('categoryGroups', groupId);
		},
		async createCategory(groupId, name) {
			const members = await membersIn(groupId);
			const position = members.length;
			const categoryId = await ctx.db.insert('categories', {
				groupId,
				name,
				position,
				kind: 'normal'
			});
			savedCategory.set(categoryId, { groupId, position });
			members.push(categoryId);
			groupNow.set(categoryId, groupId);
			return categoryId;
		},
		async moveCategory(category, groupId, index) {
			const from = groupOf(category);
			const to = groupId ?? from;
			if (index === undefined && to === from) return;
			takeOut(await membersIn(from), category._id);
			const members = await membersIn(to);
			members.splice(index ?? members.length, 0, category._id);
			groupNow.set(category._id, to);
		},
		async dropCategory(category) {
			takeOut(await membersIn(groupOf(category)), category._id);
			groupNow.delete(category._id);
		},
		async save() {
			for (const [position, groupId] of (groups ?? []).entries()) {
				if (savedGroupPosition.get(groupId) === position) continue;
				await ctx.db.patch('categoryGroups', groupId, { position });
			}
			for (const [groupId, members] of membersOf) {
				for (const [position, categoryId] of members.entries()) {
					const saved = savedCategory.get(categoryId);
					if (saved?.groupId === groupId && saved.position === position) continue;
					await ctx.db.patch('categories', categoryId, { groupId, position });
				}
			}
		}
	};
}

async function writeCategoryPositions(
	ctx: MutationCtx,
	groupId: Id<'categoryGroups'>,
	categories: readonly Doc<'categories'>[]
) {
	for (const [position, category] of categories.entries()) {
		if (category.groupId !== groupId || category.position !== position) {
			await ctx.db.patch('categories', category._id, { groupId, position });
		}
	}
}

async function writeGroupPositions(ctx: MutationCtx, groups: readonly Doc<'categoryGroups'>[]) {
	for (const [position, group] of groups.entries()) {
		if (group.position !== position) {
			await ctx.db.patch('categoryGroups', group._id, { position });
		}
	}
}

function requireIndex(index: number): number {
	if (!Number.isSafeInteger(index) || index < 0)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'out_of_range',
			field: 'position',
			meta: { min: 0 }
		});
	return index;
}
