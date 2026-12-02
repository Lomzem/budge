import { v, type Infer } from 'convex/values';

import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import {
	categoryTree,
	insertCategory,
	insertGroup,
	mergeCategory,
	moveCategory,
	moveCategoryGroup,
	readCategoryTree,
	removeCategoryGroup
} from './lib/categories';
import {
	parseCategoryOperations,
	type CategoryOperation,
	type Reference
} from './lib/categoryOperations';
import { publicError } from './lib/publicError';

const createdItems = v.object({
	groups: v.array(v.object({ id: v.id('categoryGroups'), name: v.string() })),
	categories: v.array(v.object({ id: v.id('categories'), name: v.string() }))
});

type Created = Infer<typeof createdItems>;

const managedCategories = v.object({ created: createdItems, tree: categoryTree });

export type ManagedCategories = Infer<typeof managedCategories>;

type GroupOperation = Extract<
	CategoryOperation,
	{ op: 'createGroup' | 'renameGroup' | 'moveGroup' | 'setGroupHidden' | 'removeGroup' }
>;
type CategoryOnlyOperation = Exclude<CategoryOperation, GroupOperation>;

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

async function normalGroup(
	ctx: MutationCtx,
	text: string,
	where: string
): Promise<Doc<'categoryGroups'>> {
	const id = ctx.db.normalizeId('categoryGroups', text);
	const group = id === null ? null : await ctx.db.get('categoryGroups', id);
	if (group === null) throw publicError('INVALID_INPUT', `${where} names no Category Group.`);
	if (group.kind !== 'normal') {
		throw publicError('INVALID_INPUT', `${where} names a Group Budge manages.`);
	}
	return group;
}

export async function normalCategory(
	ctx: MutationCtx,
	text: string,
	where: string
): Promise<Doc<'categories'>> {
	const id = ctx.db.normalizeId('categories', text);
	const category = id === null ? null : await ctx.db.get('categories', id);
	if (category === null) throw publicError('INVALID_INPUT', `${where} names no Category.`);
	if (category.kind !== 'normal') {
		throw publicError('INVALID_INPUT', `${where} names a Category Budge manages.`);
	}
	return category;
}

type ReferenceFields = readonly [idField: string, nameField: string];

async function referencedGroup(
	ctx: MutationCtx,
	created: Created,
	reference: Reference,
	[idField, nameField]: ReferenceFields,
	where: string
) {
	if ('id' in reference) return await normalGroup(ctx, reference.id, `${where}.${idField}`);
	const group = created.groups.find(({ name }) => sameName(name, reference.newName));
	if (group === undefined) {
		throw publicError(
			'INVALID_INPUT',
			`${where}.${nameField} names no Group an earlier operation created.`
		);
	}
	return await normalGroup(ctx, group.id, `${where}.${nameField}`);
}

async function referencedCategory(
	ctx: MutationCtx,
	created: Created,
	reference: Reference,
	[idField, nameField]: ReferenceFields,
	where: string
) {
	if ('id' in reference) return await normalCategory(ctx, reference.id, `${where}.${idField}`);
	const category = created.categories.find(({ name }) => sameName(name, reference.newName));
	if (category === undefined) {
		throw publicError(
			'INVALID_INPUT',
			`${where}.${nameField} names no Category an earlier operation created.`
		);
	}
	return await normalCategory(ctx, category.id, `${where}.${nameField}`);
}

async function requireNameNoOtherItemHas(
	ctx: MutationCtx,
	name: string,
	where: string,
	self?: Id<'categoryGroups'> | Id<'categories'>
) {
	for await (const group of ctx.db.query('categoryGroups')) {
		if (group._id !== self && sameName(group.name, name)) {
			throw publicError('INVALID_INPUT', `${where}: ${name} is already a Category Group's name.`);
		}
	}
	for await (const category of ctx.db.query('categories')) {
		if (category._id !== self && sameName(category.name, name)) {
			throw publicError('INVALID_INPUT', `${where}: ${name} is already a Category's name.`);
		}
	}
}

async function removeGroup(
	ctx: MutationCtx,
	created: Created,
	operation: Extract<GroupOperation, { op: 'removeGroup' }>,
	where: string
) {
	const group = await normalGroup(ctx, operation.groupId, `${where}.groupId`);
	const fields = ['destinationGroupId', 'destinationNewGroup'] as const;
	const destination =
		operation.destination &&
		(await referencedGroup(ctx, created, operation.destination, fields, where));
	if (destination?._id === group._id) {
		throw publicError('INVALID_INPUT', `${where} moves the Group's Categories into itself.`);
	}
	const member = await ctx.db
		.query('categories')
		.withIndex('by_group_position', (q) => q.eq('groupId', group._id))
		.first();
	if (member !== null && destination === undefined) {
		throw publicError('INVALID_INPUT', `${where} needs ${fields.join(' or ')}: it has Categories.`);
	}
	await removeCategoryGroup(ctx, { groupId: group._id, destinationGroupId: destination?._id });
}

async function applyGroupOperation(
	ctx: MutationCtx,
	created: Created,
	operation: GroupOperation,
	where: string
): Promise<void> {
	const at = (field: string) => `${where}.${field}`;
	if (operation.op === 'createGroup') {
		await requireNameNoOtherItemHas(ctx, operation.name, at('name'));
		created.groups.push({ id: await insertGroup(ctx, operation.name), name: operation.name });
		return;
	}
	if (operation.op === 'removeGroup') {
		await removeGroup(ctx, created, operation, where);
		return;
	}
	const group = await normalGroup(ctx, operation.groupId, at('groupId'));
	switch (operation.op) {
		case 'renameGroup':
			await requireNameNoOtherItemHas(ctx, operation.name, at('name'), group._id);
			await ctx.db.patch('categoryGroups', group._id, { name: operation.name });
			return;
		case 'moveGroup':
			await moveCategoryGroup(ctx, { groupId: group._id, index: operation.index });
			return;
		case 'setGroupHidden':
			await ctx.db.patch('categoryGroups', group._id, { hidden: operation.hidden });
			return;
	}
}

async function applyCategoryOperation(
	ctx: MutationCtx,
	created: Created,
	operation: CategoryOnlyOperation,
	where: string
): Promise<void> {
	const at = (field: string) => `${where}.${field}`;
	const groupFields = ['groupId', 'newGroup'] as const;
	if (operation.op === 'createCategory') {
		const group = await referencedGroup(ctx, created, operation.group, groupFields, where);
		await requireNameNoOtherItemHas(ctx, operation.name, at('name'));
		const id = await insertCategory(ctx, group._id, operation.name);
		created.categories.push({ id, name: operation.name });
		return;
	}
	const category = await normalCategory(ctx, operation.categoryId, at('categoryId'));
	switch (operation.op) {
		case 'renameCategory':
			await requireNameNoOtherItemHas(ctx, operation.name, at('name'), category._id);
			await ctx.db.patch('categories', category._id, { name: operation.name });
			return;
		case 'moveCategory': {
			const group =
				operation.group &&
				(await referencedGroup(ctx, created, operation.group, groupFields, where));
			await moveCategory(ctx, {
				categoryId: category._id,
				groupId: group?._id ?? category.groupId,
				index: operation.index
			});
			return;
		}
		case 'setCategoryHidden':
			await ctx.db.patch('categories', category._id, { hidden: operation.hidden });
			return;
		case 'removeCategory': {
			const fields = ['destinationId', 'destinationNewCategory'] as const;
			const destination = await referencedCategory(
				ctx,
				created,
				operation.destination,
				fields,
				where
			);
			if (destination._id === category._id) {
				throw publicError('INVALID_INPUT', `${where} merges the Category into itself.`);
			}
			await mergeCategory(ctx, { categoryId: category._id, destinationId: destination._id });
			return;
		}
	}
}

async function applyOperation(
	ctx: MutationCtx,
	created: Created,
	operation: CategoryOperation,
	where: string
): Promise<void> {
	switch (operation.op) {
		case 'createGroup':
		case 'renameGroup':
		case 'moveGroup':
		case 'setGroupHidden':
		case 'removeGroup':
			await applyGroupOperation(ctx, created, operation, where);
			return;
		default:
			await applyCategoryOperation(ctx, created, operation, where);
	}
}

export const manage = internalMutation({
	args: { body: v.string() },
	returns: managedCategories,
	handler: async (ctx, { body }): Promise<ManagedCategories> => {
		const operations = parseCategoryOperations(body);
		if ('refused' in operations) throw publicError('INVALID_INPUT', operations.refused);
		const created: Created = { groups: [], categories: [] };
		for (const [index, operation] of operations.entries()) {
			const where = `operations[${String(index)}]`;
			await applyOperation(ctx, created, operation, where);
		}
		return { created, tree: await readCategoryTree(ctx) };
	}
});
