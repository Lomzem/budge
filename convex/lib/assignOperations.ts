import { v } from 'convex/values';
import { Result } from 'effect';

import { isIsoDate, isIsoMonth } from '../../src/lib/shared/domain/date';
import {
	answered,
	bodyOf,
	centsAt,
	fieldsAt,
	objectAt,
	onlyFields,
	positiveCentsAt,
	problem,
	textAt,
	type Json,
	type Parsed
} from './agentBody';
import {
	MAX_ASSIGN_OPERATIONS,
	MAX_ASSIGN_REQUEST_ID_LENGTH,
	MIN_BATCH_ITEMS
} from './agentLimits';
import type { Refusal } from './agentQuery';

const categoryId = v.id('categories');
const amount = v.number();

export const assignedMoney = v.object({
	month: v.string(),
	readyToAssign: v.number(),
	results: v.array(
		v.union(
			v.object({ op: v.literal('setAssigned'), categoryId, amount }),
			v.object({
				op: v.literal('moveMoney'),
				fromCategoryId: categoryId,
				toCategoryId: categoryId,
				amount
			}),
			v.object({
				op: v.literal('cover'),
				categoryId,
				fromCategoryId: v.union(categoryId, v.null()),
				amount
			}),
			v.object({ op: v.literal('assignNeeded'), categoryId, amount })
		)
	),
	updatedCategories: v.array(v.object({ categoryId, assigned: amount, available: amount }))
});

export type AssignOperation<C extends string = string> =
	| { op: 'setAssigned'; categoryId: C; amount: number }
	| { op: 'moveMoney'; fromCategoryId: C; toCategoryId: C; amount: number }
	| { op: 'cover'; categoryId: C; fromCategoryId: C | null }
	| { op: 'assignNeeded'; categoryId: C };

export interface AssignRequest {
	requestId: string | undefined;
	month: string;
	today: string;
	operations: AssignOperation[];
}

const ASSIGN_OPS = [
	'setAssigned',
	'moveMoney',
	'cover',
	'assignNeeded'
] as const satisfies readonly AssignOperation['op'][];

function operationOf(
	op: AssignOperation['op'],
	object: Json,
	where: string
): Parsed<AssignOperation> {
	const at = (field: string) => `${where}.${field}`;
	const fields = (...allowed: string[]) => onlyFields(object, ['op', ...allowed], where);
	return Result.gen(function* () {
		switch (op) {
			case 'setAssigned':
				yield* fields('categoryId', 'amount');
				return {
					op,
					categoryId: yield* textAt(object.categoryId, at('categoryId')),
					amount: yield* centsAt(object.amount, at('amount'))
				};
			case 'moveMoney': {
				yield* fields('fromCategoryId', 'toCategoryId', 'amount');
				const fromCategoryId = yield* textAt(object.fromCategoryId, at('fromCategoryId'));
				const toCategoryId = yield* textAt(object.toCategoryId, at('toCategoryId'));
				if (fromCategoryId === toCategoryId) {
					return yield* problem(`${where} moves money from a Category into itself.`);
				}
				const amount = yield* positiveCentsAt(object.amount, at('amount'));
				return { op, fromCategoryId, toCategoryId, amount };
			}
			case 'cover': {
				yield* fields('categoryId', 'fromCategoryId');
				const categoryId = yield* textAt(object.categoryId, at('categoryId'));
				if (object.fromCategoryId === undefined) return { op, categoryId, fromCategoryId: null };
				const fromCategoryId = yield* textAt(object.fromCategoryId, at('fromCategoryId'));
				if (fromCategoryId === categoryId) {
					return yield* problem(`${where} covers a Category from itself.`);
				}
				return { op, categoryId, fromCategoryId };
			}
			case 'assignNeeded':
				yield* fields('categoryId');
				return { op, categoryId: yield* textAt(object.categoryId, at('categoryId')) };
		}
	});
}

function parseOperation(value: unknown, index: number): Parsed<AssignOperation> {
	const where = `operations[${String(index)}]`;
	return Result.gen(function* () {
		const object = yield* objectAt(value, where);
		const op = ASSIGN_OPS.find((name) => name === object.op);
		if (op === undefined) {
			return yield* problem(`${where}.op must be one of ${ASSIGN_OPS.join(', ')}.`);
		}
		return yield* operationOf(op, object, where);
	});
}

function requestOf(value: unknown): Parsed<AssignRequest> {
	return Result.gen(function* () {
		const body = yield* fieldsAt(
			value,
			['month', 'today', 'operations', 'requestId'],
			'The request'
		);
		const { month, today, operations, requestId } = body;
		if (
			requestId !== undefined &&
			(typeof requestId !== 'string' ||
				requestId.trim() === '' ||
				requestId.length > MAX_ASSIGN_REQUEST_ID_LENGTH)
		) {
			return yield* problem(
				`requestId must be non-empty text up to ${String(MAX_ASSIGN_REQUEST_ID_LENGTH)} characters.`
			);
		}
		if (typeof month !== 'string' || !isIsoMonth(month)) {
			return yield* problem('month must be YYYY-MM, e.g. 2026-10.');
		}
		if (typeof today !== 'string' || !isIsoDate(today)) {
			return yield* problem("today must be the owner's local date as YYYY-MM-DD.");
		}
		if (
			!Array.isArray(operations) ||
			operations.length < MIN_BATCH_ITEMS ||
			operations.length > MAX_ASSIGN_OPERATIONS
		) {
			return yield* problem(
				`operations must list ${String(MIN_BATCH_ITEMS)} to ${String(MAX_ASSIGN_OPERATIONS)} operations.`
			);
		}
		return {
			requestId,
			month,
			today,
			operations: yield* Result.all(
				operations.map((item: unknown, index) => parseOperation(item, index))
			)
		};
	});
}

export function parseAssignRequest(text: string): AssignRequest | Refusal {
	return answered(Result.flatMap(bodyOf(text), requestOf));
}
