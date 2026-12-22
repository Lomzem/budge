import { Result } from 'effect';

import { MAX_CENTS } from '../../src/lib/shared/domain/money';
import type { Refusal } from './agentQuery';

export type Json = Record<string, unknown>;
export type Parsed<T> = Result.Result<T, string>;

export const ok = Result.succeed;
export const problem = Result.fail;

export function objectAt(value: unknown, where: string): Parsed<Json> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return problem(`${where} must be a JSON object.`);
	}
	return ok(value as Json);
}

export function onlyFields(object: Json, allowed: readonly string[], where: string): Parsed<Json> {
	const unknown = Object.keys(object).find((field) => !allowed.includes(field));
	if (unknown === undefined) return ok(object);
	return problem(`${where} has unknown field ${unknown}. Accepted fields: ${allowed.join(', ')}.`);
}

export function fieldsAt(value: unknown, allowed: readonly string[], where: string): Parsed<Json> {
	return Result.flatMap(objectAt(value, where), (object) => onlyFields(object, allowed, where));
}

export function textAt(value: unknown, where: string): Parsed<string> {
	if (typeof value !== 'string' || value.trim() === '') {
		return problem(`${where} must be non-empty text.`);
	}
	return ok(value.trim());
}

export function oneOf<A extends string, B extends string>(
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

export function answered<T>(parsed: Parsed<T>): T | Refusal {
	return Result.isSuccess(parsed) ? parsed.success : { refused: parsed.failure };
}
