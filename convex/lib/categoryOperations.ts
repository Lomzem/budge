import { Result } from 'effect';

import {
	answered,
	bodyOf,
	fieldsAt,
	objectAt,
	ok,
	oneOf,
	onlyFields,
	problem,
	textAt,
	type Json,
	type Parsed
} from './agentBody';
import { MAX_CATEGORY_OPERATIONS, MIN_BATCH_ITEMS } from './agentLimits';
import type { Refusal } from './agentQuery';

export type Reference = { id: string } | { newName: string };

export type CategoryOperation =
	| { op: 'createGroup'; name: string }
	| { op: 'renameGroup'; groupId: string; name: string }
	| { op: 'moveGroup'; groupId: string; index: number }
	| { op: 'setGroupHidden'; groupId: string; hidden: boolean }
	| { op: 'removeGroup'; groupId: string; destination: Reference | undefined }
	| { op: 'createCategory'; name: string; group: Reference }
	| { op: 'renameCategory'; categoryId: string; name: string }
	| { op: 'moveCategory'; categoryId: string; group: Reference | undefined; index?: number }
	| { op: 'setCategoryHidden'; categoryId: string; hidden: boolean }
	| { op: 'removeCategory'; categoryId: string; destination: Reference };

type CategoryOp = CategoryOperation['op'];

const CATEGORY_OPS = [
	'createGroup',
	'renameGroup',
	'moveGroup',
	'setGroupHidden',
	'removeGroup',
	'createCategory',
	'renameCategory',
	'moveCategory',
	'setCategoryHidden',
	'removeCategory'
] as const satisfies readonly CategoryOp[];

function indexAt(value: unknown, where: string): Parsed<number> {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		return problem(`${where} must be a position counting from 0.`);
	}
	return ok(value);
}

function hiddenAt(value: unknown, where: string): Parsed<boolean> {
	return typeof value === 'boolean' ? ok(value) : problem(`${where} must be true or false.`);
}

function reference(
	object: Json,
	idField: string,
	nameField: string,
	where: string
): Parsed<Reference> {
	return Result.map(oneOf(object, idField, nameField, where), ({ field, text }) =>
		field === idField ? { id: text } : { newName: text }
	);
}

function optionalReference(
	object: Json,
	idField: string,
	nameField: string,
	where: string
): Parsed<Reference | undefined> {
	if (object[idField] === undefined && object[nameField] === undefined) return ok(undefined);
	return reference(object, idField, nameField, where);
}

function operationOf(op: CategoryOp, object: Json, where: string): Parsed<CategoryOperation> {
	const at = (field: string) => `${where}.${field}`;
	const fields = (...allowed: string[]) => onlyFields(object, ['op', ...allowed], where);
	return Result.gen(function* () {
		switch (op) {
			case 'createGroup':
				yield* fields('name');
				return { op, name: yield* textAt(object.name, at('name')) };
			case 'renameGroup':
				yield* fields('groupId', 'name');
				return {
					op,
					groupId: yield* textAt(object.groupId, at('groupId')),
					name: yield* textAt(object.name, at('name'))
				};
			case 'moveGroup':
				yield* fields('groupId', 'index');
				return {
					op,
					groupId: yield* textAt(object.groupId, at('groupId')),
					index: yield* indexAt(object.index, at('index'))
				};
			case 'setGroupHidden':
				yield* fields('groupId', 'hidden');
				return {
					op,
					groupId: yield* textAt(object.groupId, at('groupId')),
					hidden: yield* hiddenAt(object.hidden, at('hidden'))
				};
			case 'removeGroup':
				yield* fields('groupId', 'destinationGroupId', 'destinationNewGroup');
				return {
					op,
					groupId: yield* textAt(object.groupId, at('groupId')),
					destination: yield* optionalReference(
						object,
						'destinationGroupId',
						'destinationNewGroup',
						where
					)
				};
			case 'createCategory':
				yield* fields('name', 'groupId', 'newGroup');
				return {
					op,
					name: yield* textAt(object.name, at('name')),
					group: yield* reference(object, 'groupId', 'newGroup', where)
				};
			case 'renameCategory':
				yield* fields('categoryId', 'name');
				return {
					op,
					categoryId: yield* textAt(object.categoryId, at('categoryId')),
					name: yield* textAt(object.name, at('name'))
				};
			case 'moveCategory': {
				yield* fields('categoryId', 'groupId', 'newGroup', 'index');
				const categoryId = yield* textAt(object.categoryId, at('categoryId'));
				const group = yield* optionalReference(object, 'groupId', 'newGroup', where);
				if (object.index === undefined) {
					if (group === undefined) {
						return yield* problem(`${where} needs groupId, newGroup, or index.`);
					}
					return { op, categoryId, group };
				}
				return { op, categoryId, group, index: yield* indexAt(object.index, at('index')) };
			}
			case 'setCategoryHidden':
				yield* fields('categoryId', 'hidden');
				return {
					op,
					categoryId: yield* textAt(object.categoryId, at('categoryId')),
					hidden: yield* hiddenAt(object.hidden, at('hidden'))
				};
			case 'removeCategory':
				yield* fields('categoryId', 'destinationId', 'destinationNewCategory');
				return {
					op,
					categoryId: yield* textAt(object.categoryId, at('categoryId')),
					destination: yield* reference(object, 'destinationId', 'destinationNewCategory', where)
				};
		}
	});
}

function parseOperation(value: unknown, index: number): Parsed<CategoryOperation> {
	const where = `operations[${String(index)}]`;
	return Result.gen(function* () {
		const object = yield* objectAt(value, where);
		const op = CATEGORY_OPS.find((name) => name === object.op);
		if (op === undefined) {
			return yield* problem(`${where}.op must be one of ${CATEGORY_OPS.join(', ')}.`);
		}
		return yield* operationOf(op, object, where);
	});
}

function operationsOf(value: unknown): Parsed<CategoryOperation[]> {
	return Result.gen(function* () {
		const body = yield* fieldsAt(value, ['operations'], 'The request');
		const operations = body.operations;
		if (
			!Array.isArray(operations) ||
			operations.length < MIN_BATCH_ITEMS ||
			operations.length > MAX_CATEGORY_OPERATIONS
		) {
			return yield* problem(
				`operations must list ${String(MIN_BATCH_ITEMS)} to ${String(MAX_CATEGORY_OPERATIONS)} operations.`
			);
		}
		return yield* Result.all(operations.map((item: unknown, index) => parseOperation(item, index)));
	});
}

export function parseCategoryOperations(text: string): CategoryOperation[] | Refusal {
	return answered(Result.flatMap(bodyOf(text), operationsOf));
}
