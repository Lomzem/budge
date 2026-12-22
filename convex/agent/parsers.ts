import { type Infer, v } from 'convex/values';
import { Result } from 'effect';

import { isIsoDate, isIsoMonth } from '../../src/lib/shared/domain/date';
import { readPublicError } from '../../src/lib/shared/domain/errors';
import { MAX_CENTS } from '../../src/lib/shared/domain/money';
import {
	type AssignOperation,
	MAX_ASSIGN_OPERATIONS,
	requireTarget,
	type StoredTarget
} from '../budget/model';

export const MIN_BATCH_ITEMS = 1;
export const MAX_CATEGORY_OPERATIONS = 50;
export const MAX_TARGETS = 50;
export const MAX_ASSIGN_REQUEST_ID_LENGTH = 128;
export const MAX_APPROVAL_TRANSACTIONS = 100;

type Json = Record<string, unknown>;
type Parsed<T> = Result.Result<T, string>;

const ok = Result.succeed;
const problem = Result.fail;

function objectAt(value: unknown, where: string): Parsed<Json> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return problem(`${where} must be a JSON object.`);
	}
	return ok(value as Json);
}

function onlyFields(object: Json, allowed: readonly string[], where: string): Parsed<Json> {
	const unknown = Object.keys(object).find((field) => !allowed.includes(field));
	if (unknown === undefined) return ok(object);
	return problem(`${where} has unknown field ${unknown}. Accepted fields: ${allowed.join(', ')}.`);
}

function fieldsAt(value: unknown, allowed: readonly string[], where: string): Parsed<Json> {
	return Result.flatMap(objectAt(value, where), (object) => onlyFields(object, allowed, where));
}

function textAt(value: unknown, where: string): Parsed<string> {
	if (typeof value !== 'string' || value.trim() === '') {
		return problem(`${where} must be non-empty text.`);
	}
	return ok(value.trim());
}

function oneOf<A extends string, B extends string>(
	object: Json,
	a: A,
	b: B,
	where: string
): Parsed<{ field: A | B; text: string }> {
	const hasA = object[a] !== undefined;
	if (hasA === (object[b] !== undefined)) {
		return problem(`${where} needs exactly one of ${a} or ${b}.`);
	}
	const field = hasA ? a : b;
	return Result.map(textAt(object[field], `${where}.${field}`), (text) => ({ field, text }));
}

export const MAX_DOLLARS = MAX_CENTS / 100;

export const isWholeCents = (dollars: number) => Math.round(dollars * 100) / 100 === dollars;

export function centsAt(value: unknown, where: string): Parsed<number> {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return problem(`${where} must be a dollar amount.`);
	}
	if (Math.abs(value) > MAX_DOLLARS) {
		return problem(
			`${where} must be from -${String(MAX_DOLLARS)} to ${String(MAX_DOLLARS)} dollars.`
		);
	}
	if (!isWholeCents(value)) return problem(`${where} must be whole cents.`);
	const cents = Math.round(value * 100);
	return ok(cents === 0 ? 0 : cents);
}

export function positiveCentsAt(value: unknown, where: string): Parsed<number> {
	return Result.flatMap(centsAt(value, where), (cents) =>
		cents > 0 ? ok(cents) : problem(`${where} must be above 0 dollars.`)
	);
}

const STRING_OR_NUMBER = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const NUMBER_PARTS = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

function decimalOf(number: string) {
	const [, sign = '', whole = '', fraction = '', exponent = '0'] = NUMBER_PARTS.exec(number) ?? [];
	const digits = whole + fraction;
	let start = 0;
	while (digits[start] === '0') start++;
	let end = digits.length;
	while (end > start && digits[end - 1] === '0') end--;
	if (start === end) return '0';
	const significant = digits.slice(start, end);
	const shift = Number(exponent) - fraction.length + digits.length - end;
	return `${sign}${significant}e${String(shift)}`;
}

function readsExactly(number: string) {
	const value = Number(number);
	return Number.isFinite(value) && decimalOf(String(value)) === decimalOf(number);
}

function inexactNumberIn(text: string) {
	return Array.from(text.matchAll(STRING_OR_NUMBER), ([token]) => token).find(
		(token) => !token.startsWith('"') && !readsExactly(token)
	);
}

export function bodyOf(text: string): Parsed<unknown> {
	const body = Result.mapError(
		Result.try(() => JSON.parse(text) as unknown),
		() => 'The request body must be JSON.'
	);
	return Result.flatMap(body, (parsed) => {
		const inexact = inexactNumberIn(text);
		if (inexact === undefined) return ok(parsed);
		return problem(`The request body number ${inexact} cannot be read exactly.`);
	});
}

function answered<T>(parsed: Parsed<T>): T | Refusal {
	return Result.isSuccess(parsed) ? parsed.success : { refused: parsed.failure };
}

export interface Refusal {
	refused: string;
}

export const TRANSACTIONS_LIMIT = 100;
const DEFAULT_TRANSACTIONS_LIMIT = 50;

const TRANSACTION_PARAMETERS = [
	'from',
	'to',
	'accountId',
	'categoryId',
	'splitLines',
	'uncategorized',
	'approval',
	'search',
	'limit',
	'cursor'
] as const;

function unknownParameterIn(query: URLSearchParams, allowed: readonly string[]) {
	const unknown = [...query.keys()].find((name) => !allowed.includes(name));
	if (unknown === undefined) return null;
	const accepted = allowed.length === 0 ? 'none' : allowed.join(', ');
	return `Unknown parameter ${unknown}. Accepted parameters: ${accepted}.`;
}

function firstRefusal(problems: (string | null)[]): Refusal | null {
	const problem = problems.find((candidate): candidate is string => candidate !== null);
	return problem === undefined ? null : { refused: problem };
}

export function parseEmptyQuery(query: URLSearchParams): Refusal | null {
	return firstRefusal([unknownParameterIn(query, [])]);
}

export function parseBudgetQuery(
	query: URLSearchParams
): Refusal | { month: string; today: string } {
	const month = query.get('month') ?? '';
	const today = query.get('today') ?? '';
	const refusal = firstRefusal([
		unknownParameterIn(query, ['month', 'today']),
		isIsoMonth(month) ? null : 'month must be YYYY-MM, e.g. 2026-10.',
		isIsoDate(today) ? null : "today must be the owner's local date as YYYY-MM-DD."
	]);
	return refusal ?? { month, today };
}

function dateProblem(query: URLSearchParams, name: 'from' | 'to') {
	const value = query.get(name);
	return value === null || isIsoDate(value) ? null : `${name} must be a date as YYYY-MM-DD.`;
}

function flagProblem(query: URLSearchParams, name: 'uncategorized' | 'splitLines') {
	const value = query.get(name);
	return value === null || value === 'true' ? null : `${name} accepts only true.`;
}

const APPROVALS = ['approved', 'unapproved'] as const;

type Approval = (typeof APPROVALS)[number];

function limitOf(query: URLSearchParams) {
	const value = query.get('limit');
	if (value === null) return DEFAULT_TRANSACTIONS_LIMIT;
	const limit = /^\d+$/.test(value) ? Number(value) : NaN;
	return limit >= 1 && limit <= TRANSACTIONS_LIMIT ? limit : null;
}

function transactionsProblems(query: URLSearchParams, approval: Approval | undefined) {
	return [
		unknownParameterIn(query, TRANSACTION_PARAMETERS),
		dateProblem(query, 'from'),
		dateProblem(query, 'to'),
		flagProblem(query, 'uncategorized'),
		flagProblem(query, 'splitLines'),
		query.has('approval') && approval === undefined
			? 'approval must be approved or unapproved.'
			: null,
		query.has('uncategorized') && query.has('categoryId')
			? 'Pick categoryId or uncategorized=true, not both.'
			: null,
		query.has('splitLines') && !query.has('categoryId')
			? 'splitLines=true needs the categoryId the split lines are in.'
			: null
	];
}

export function parseTransactionsQuery(query: URLSearchParams) {
	const limit = limitOf(query);
	if (limit === null) {
		return { refused: `limit must be a whole number from 1 to ${String(TRANSACTIONS_LIMIT)}.` };
	}
	const approval = APPROVALS.find((candidate) => candidate === query.get('approval'));
	const refusal = firstRefusal(transactionsProblems(query, approval));
	if (refusal !== null) return refusal;
	return {
		from: query.get('from') ?? undefined,
		to: query.get('to') ?? undefined,
		accountId: query.get('accountId') ?? undefined,
		categoryId: query.get('categoryId') ?? undefined,
		search: query.get('search') ?? undefined,
		approval,
		uncategorized: query.has('uncategorized') ? (true as const) : undefined,
		splitLines: query.has('splitLines'),
		paginationOpts: { numItems: limit, cursor: query.get('cursor') }
	};
}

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

function categoryOperationOf(
	op: CategoryOp,
	object: Json,
	where: string
): Parsed<CategoryOperation> {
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

function parseCategoryOperation(value: unknown, index: number): Parsed<CategoryOperation> {
	const where = `operations[${String(index)}]`;
	return Result.gen(function* () {
		const object = yield* objectAt(value, where);
		const op = CATEGORY_OPS.find((name) => name === object.op);
		if (op === undefined) {
			return yield* problem(`${where}.op must be one of ${CATEGORY_OPS.join(', ')}.`);
		}
		return yield* categoryOperationOf(op, object, where);
	});
}

function categoryOperationsOf(value: unknown): Parsed<CategoryOperation[]> {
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
		return yield* Result.all(
			operations.map((item: unknown, index) => parseCategoryOperation(item, index))
		);
	});
}

export function parseCategoryOperations(text: string): CategoryOperation[] | Refusal {
	return answered(Result.flatMap(bodyOf(text), categoryOperationsOf));
}

const assignedCategory = v.id('categories');
const assignedAmount = v.number();

export const assignedMoney = v.object({
	month: v.string(),
	readyToAssign: v.number(),
	results: v.array(
		v.union(
			v.object({
				op: v.literal('setAssigned'),
				categoryId: assignedCategory,
				amount: assignedAmount
			}),
			v.object({
				op: v.literal('moveMoney'),
				fromCategoryId: assignedCategory,
				toCategoryId: assignedCategory,
				amount: assignedAmount
			}),
			v.object({
				op: v.literal('cover'),
				categoryId: assignedCategory,
				fromCategoryId: v.union(assignedCategory, v.null()),
				amount: assignedAmount
			}),
			v.object({
				op: v.literal('assignNeeded'),
				categoryId: assignedCategory,
				amount: assignedAmount
			})
		)
	),
	updatedCategories: v.array(
		v.object({ categoryId: assignedCategory, assigned: assignedAmount, available: assignedAmount })
	)
});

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

function assignOperationOf(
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

function parseAssignOperation(value: unknown, index: number): Parsed<AssignOperation> {
	const where = `operations[${String(index)}]`;
	return Result.gen(function* () {
		const object = yield* objectAt(value, where);
		const op = ASSIGN_OPS.find((name) => name === object.op);
		if (op === undefined) {
			return yield* problem(`${where}.op must be one of ${ASSIGN_OPS.join(', ')}.`);
		}
		return yield* assignOperationOf(op, object, where);
	});
}

function assignRequestOf(value: unknown): Parsed<AssignRequest> {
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
				operations.map((item: unknown, index) => parseAssignOperation(item, index))
			)
		};
	});
}

export function parseAssignRequest(text: string): AssignRequest | Refusal {
	return answered(Result.flatMap(bodyOf(text), assignRequestOf));
}

export interface TargetChange {
	categoryId: string;
	target: StoredTarget | null;
}

const MONTHLY_MODES = ['refill', 'setAside'] as const;

function numberAt(value: unknown, where: string): Parsed<number | undefined> {
	if (value === undefined) return ok(undefined);
	return typeof value === 'number' ? ok(value) : problem(`${where} must be a number.`);
}

function wireTarget(object: Json, where: string): Parsed<StoredTarget> {
	const at = (field: string) => `${where}.${field}`;
	const fields = (...allowed: string[]) =>
		onlyFields(object, ['kind', 'amount', ...allowed], where);
	return Result.gen(function* () {
		if (object.kind === 'monthly') {
			yield* fields('mode', 'dueDay');
			const mode = MONTHLY_MODES.find((name) => name === object.mode);
			if (mode === undefined) {
				return yield* problem(`${at('mode')} must be one of ${MONTHLY_MODES.join(', ')}.`);
			}
			const dueDay = yield* numberAt(object.dueDay, at('dueDay'));
			const amount = yield* positiveCentsAt(object.amount, at('amount'));
			return dueDay === undefined
				? { kind: 'monthly', amount, mode }
				: { kind: 'monthly', amount, mode, dueDay };
		}
		if (object.kind === 'byDate') {
			yield* fields('firstDate', 'everyMonths');
			const firstDate = yield* textAt(object.firstDate, at('firstDate'));
			const everyMonths = yield* numberAt(object.everyMonths, at('everyMonths'));
			const amount = yield* positiveCentsAt(object.amount, at('amount'));
			return everyMonths === undefined
				? { kind: 'byDate', amount, firstDate }
				: { kind: 'byDate', amount, firstDate, everyMonths };
		}
		return yield* problem(`${at('kind')} must be one of monthly, byDate.`);
	});
}

function targetAt(value: unknown, where: string): Parsed<StoredTarget | null> {
	if (value === null) return ok(null);
	return Result.gen(function* () {
		const target = yield* wireTarget(yield* objectAt(value, where), where);
		return yield* Result.try({
			try: () => requireTarget(target),
			catch: (error) => `${where}: ${readPublicError(error)?.message ?? String(error)}`
		});
	});
}

function targetChangeAt(value: unknown, index: number): Parsed<TargetChange> {
	const where = `targets[${String(index)}]`;
	return Result.gen(function* () {
		const object = yield* fieldsAt(value, ['categoryId', 'target'], where);
		const categoryId = yield* textAt(object.categoryId, `${where}.categoryId`);
		if (object.target === undefined)
			return yield* problem(`${where}.target must be a Target or null.`);
		return { categoryId, target: yield* targetAt(object.target, `${where}.target`) };
	});
}

function targetChangesOf(value: unknown): Parsed<TargetChange[]> {
	return Result.gen(function* () {
		const body = yield* fieldsAt(value, ['targets'], 'The request');
		const targets = body.targets;
		if (
			!Array.isArray(targets) ||
			targets.length < MIN_BATCH_ITEMS ||
			targets.length > MAX_TARGETS
		) {
			return yield* problem(
				`targets must list ${String(MIN_BATCH_ITEMS)} to ${String(MAX_TARGETS)} Categories.`
			);
		}
		return yield* Result.all(targets.map((item: unknown, index) => targetChangeAt(item, index)));
	});
}

export function parseTargetChanges(text: string): TargetChange[] | Refusal {
	return answered(Result.flatMap(bodyOf(text), targetChangesOf));
}

export const proposalOutcome = v.union(
	v.literal('applied'),
	v.literal('changed'),
	v.literal('transfer'),
	v.literal('startingBalance'),
	v.literal('split'),
	v.literal('notAllowed')
);

export type ProposalOutcome = Infer<typeof proposalOutcome>;

export const transferOutcome = v.union(
	v.literal('applied'),
	v.literal('changed'),
	v.literal('transfer'),
	v.literal('startingBalance'),
	v.literal('split'),
	v.literal('notEligible')
);

export type TransferOutcome = Infer<typeof transferOutcome>;

export const PROPOSAL_CHANGE_LIMIT = 100;
export const NEW_NAME_LIMIT = 20;
export const PROPOSAL_ID = /^[\w.:-]{1,100}$/;

export type ChangeTarget = { categoryId: string } | { newCategory: string };
export type GroupChoice = { groupId: string } | { newGroup: string };

export interface ProposedChange {
	transactionId: string;
	line?: number | undefined;
	fromCategoryId: string | null;
	to: ChangeTarget;
}

export interface ProposedTransferSide {
	transactionId: string;
	revision: string;
}

export interface ProposedTransfer {
	first: ProposedTransferSide;
	second: ProposedTransferSide;
}

export interface NewCategory {
	name: string;
	group: GroupChoice;
}

export interface Proposal {
	id: string;
	newGroups: string[];
	newCategories: NewCategory[];
	changes: ProposedChange[];
	transfers: ProposedTransfer[];
}

function listAt<T>(
	value: unknown,
	where: string,
	limit: number,
	parse: (item: unknown, index: number) => Parsed<T>
): Parsed<T[]> {
	if (value === undefined) return ok([]);
	if (!Array.isArray(value)) return problem(`${where} must be a list.`);
	if (value.length > limit) return problem(`${where} takes at most ${String(limit)} items.`);
	return Result.all(value.map((item: unknown, index) => parse(item, index)));
}

function lineAt(value: unknown, where: string): Parsed<number | undefined> {
	if (value === undefined) return ok(undefined);
	if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
		return problem(`${where}.line must be a split line's position, counting from 0.`);
	}
	return ok(value);
}

function fromAt(value: unknown, where: string): Parsed<string | null> {
	if (value === undefined) {
		return problem(`${where}.fromCategoryId must be the Category you read, or null.`);
	}
	return value === null ? ok(null) : textAt(value, `${where}.fromCategoryId`);
}

const CHANGE_FIELDS = ['transactionId', 'line', 'fromCategoryId', 'toCategoryId', 'toNewCategory'];

function parseChange(value: unknown, index: number): Parsed<ProposedChange> {
	const where = `changes[${String(index)}]`;
	return Result.gen(function* () {
		const change = yield* fieldsAt(value, CHANGE_FIELDS, where);
		const transactionId = yield* textAt(change.transactionId, `${where}.transactionId`);
		const line = yield* lineAt(change.line, where);
		const fromCategoryId = yield* fromAt(change.fromCategoryId, where);
		const to = yield* oneOf(change, 'toCategoryId', 'toNewCategory', where);
		if (to.field === 'toCategoryId' && to.text === fromCategoryId) {
			return yield* problem(`${where} moves the Transaction to the Category it already has.`);
		}
		const target: ChangeTarget =
			to.field === 'toCategoryId' ? { categoryId: to.text } : { newCategory: to.text };
		return { transactionId, line, fromCategoryId, to: target };
	});
}

const TRANSFER_SIDE_FIELDS = ['transactionId', 'revision'];

function parseTransferSide(value: unknown, where: string): Parsed<ProposedTransferSide> {
	return Result.gen(function* () {
		const side = yield* fieldsAt(value, TRANSFER_SIDE_FIELDS, where);
		const transactionId = yield* textAt(side.transactionId, `${where}.transactionId`);
		const revision = yield* textAt(side.revision, `${where}.revision`);
		return { transactionId, revision };
	});
}

function parseTransfer(value: unknown, index: number): Parsed<ProposedTransfer> {
	const where = `transfers[${String(index)}]`;
	return Result.gen(function* () {
		const transfer = yield* fieldsAt(value, ['first', 'second'], where);
		const first = yield* parseTransferSide(transfer.first, `${where}.first`);
		const second = yield* parseTransferSide(transfer.second, `${where}.second`);
		if (first.transactionId === second.transactionId) {
			return yield* problem(`${where} must name two different Transactions.`);
		}
		return { first, second };
	});
}

function parseNewCategory(value: unknown, index: number): Parsed<NewCategory> {
	const where = `newCategories[${String(index)}]`;
	return Result.gen(function* () {
		const category = yield* fieldsAt(value, ['name', 'groupId', 'newGroup'], where);
		const name = yield* textAt(category.name, `${where}.name`);
		const group = yield* oneOf(category, 'groupId', 'newGroup', where);
		const choice: GroupChoice =
			group.field === 'groupId' ? { groupId: group.text } : { newGroup: group.text };
		return { name, group: choice };
	});
}

function duplicateIn(names: readonly string[], what: string): string | undefined {
	const seen = new Set<string>();
	for (const name of names) {
		const key = name.toLowerCase();
		if (seen.has(key)) return `${what} lists ${name} twice.`;
		seen.add(key);
	}
	return undefined;
}

export function groupAndCategoryShareIn({
	newGroups,
	newCategories
}: Pick<Proposal, 'newGroups' | 'newCategories'>): string | undefined {
	const groups = new Set(newGroups.map((name) => name.toLowerCase()));
	const shared = newCategories.find(({ name }) => groups.has(name.toLowerCase()))?.name;
	return shared === undefined ? undefined : `newGroups and newCategories both list ${shared}.`;
}

function unlistedIn(
	names: readonly (string | undefined)[],
	listed: readonly string[],
	where: string,
	list: string
): string | undefined {
	const known = new Set(listed.map((name) => name.toLowerCase()));
	const index = names.findIndex((name) => name !== undefined && !known.has(name.toLowerCase()));
	if (index === -1) return undefined;
	return `${where}[${String(index)}] names ${String(names[index])}, which is not in ${list}.`;
}

function transferOverlapIn(
	changes: readonly ProposedChange[],
	transfers: readonly ProposedTransfer[]
): string | undefined {
	const changedIds = new Set(changes.map((change) => change.transactionId));
	const seen = new Set<string>();
	for (const transfer of transfers) {
		for (const side of [transfer.first, transfer.second]) {
			if (changedIds.has(side.transactionId)) {
				return `changes and transfers both list ${side.transactionId}.`;
			}
			if (seen.has(side.transactionId)) return `transfers lists ${side.transactionId} twice.`;
			seen.add(side.transactionId);
		}
	}
	return undefined;
}

function inconsistencyIn({ newGroups, newCategories, changes, transfers }: Omit<Proposal, 'id'>) {
	const categoryNames = newCategories.map((category) => category.name);
	return (
		duplicateIn(newGroups, 'newGroups') ??
		duplicateIn(categoryNames, 'newCategories') ??
		duplicateIn(
			changes.map(({ transactionId, line }) =>
				line === undefined ? transactionId : `${transactionId} line ${String(line)}`
			),
			'changes'
		) ??
		transferOverlapIn(changes, transfers) ??
		unlistedIn(
			newCategories.map(({ group }) => ('newGroup' in group ? group.newGroup : undefined)),
			newGroups,
			'newCategories',
			'newGroups'
		) ??
		unlistedIn(
			changes.map(({ to }) => ('newCategory' in to ? to.newCategory : undefined)),
			categoryNames,
			'changes',
			'newCategories'
		)
	);
}

function proposalOf(value: unknown): Parsed<Proposal> {
	return Result.gen(function* () {
		const body = yield* fieldsAt(
			value,
			['id', 'newGroups', 'newCategories', 'changes', 'transfers'],
			'The proposal'
		);
		const id = yield* textAt(body.id, 'id');
		if (!PROPOSAL_ID.test(id))
			return yield* problem('id takes up to 100 letters, digits, and . _ : -');
		const changes = yield* listAt(body.changes, 'changes', PROPOSAL_CHANGE_LIMIT, parseChange);
		const transfers = yield* listAt(
			body.transfers,
			'transfers',
			PROPOSAL_CHANGE_LIMIT,
			parseTransfer
		);
		if (changes.length + transfers.length === 0) {
			return yield* problem('The proposal must list at least one change or transfer.');
		}
		if (changes.length + transfers.length > PROPOSAL_CHANGE_LIMIT) {
			return yield* problem(
				`The proposal takes at most ${String(PROPOSAL_CHANGE_LIMIT)} changes and transfers.`
			);
		}
		const newGroups = yield* listAt(body.newGroups, 'newGroups', NEW_NAME_LIMIT, (name, index) =>
			textAt(name, `newGroups[${String(index)}]`)
		);
		const newCategories = yield* listAt(
			body.newCategories,
			'newCategories',
			NEW_NAME_LIMIT,
			parseNewCategory
		);
		const proposal = { id, newGroups, newCategories, changes, transfers };
		const inconsistency = inconsistencyIn(proposal);
		if (inconsistency !== undefined) return yield* problem(inconsistency);
		return proposal;
	});
}

export function parseProposal(text: string): Proposal | Refusal {
	return answered(Result.flatMap(bodyOf(text), proposalOf));
}

export function parseProposalId(text: string): { id: string } | Refusal {
	return answered(
		Result.gen(function* () {
			const body = yield* fieldsAt(yield* bodyOf(text), ['id'], 'The request');
			return { id: yield* textAt(body.id, 'id') };
		})
	);
}

interface ApprovalRequest {
	transactionIds: string[];
	approved: boolean;
}

function uniqueIds(ids: string[]): Parsed<string[]> {
	const firstIndexOf = new Map<string, number>();
	for (const [index, id] of ids.entries()) {
		const first = firstIndexOf.get(id);
		if (first !== undefined) {
			return problem(
				`transactionIds[${String(index)}] repeats transactionIds[${String(first)}]. List each Transaction once.`
			);
		}
		firstIndexOf.set(id, index);
	}
	return ok(ids);
}

function approvalRequestOf(value: unknown): Parsed<ApprovalRequest> {
	return Result.gen(function* () {
		const body = yield* fieldsAt(value, ['transactionIds', 'approved'], 'The request');
		const { transactionIds, approved } = body;
		if (typeof approved !== 'boolean') return yield* problem('approved must be true or false.');
		if (
			!Array.isArray(transactionIds) ||
			transactionIds.length < MIN_BATCH_ITEMS ||
			transactionIds.length > MAX_APPROVAL_TRANSACTIONS
		) {
			return yield* problem(
				`transactionIds must list ${String(MIN_BATCH_ITEMS)} to ${String(MAX_APPROVAL_TRANSACTIONS)} Transaction IDs.`
			);
		}
		const ids = yield* Result.all(
			transactionIds.map((id: unknown, index) => textAt(id, `transactionIds[${String(index)}]`))
		);
		return { transactionIds: yield* uniqueIds(ids), approved };
	});
}

export function parseApprovalRequest(text: string): ApprovalRequest | Refusal {
	return answered(Result.flatMap(bodyOf(text), approvalRequestOf));
}
