import { Result } from 'effect';

import { readPublicError } from '../../src/lib/shared/domain/errors';
import {
	answered,
	bodyOf,
	fieldsAt,
	objectAt,
	ok,
	onlyFields,
	positiveCentsAt,
	problem,
	textAt,
	type Json,
	type Parsed
} from './agentBody';
import { MAX_TARGETS, MIN_BATCH_ITEMS } from './agentLimits';
import type { Refusal } from './agentQuery';
import { requireTarget, type StoredTarget } from './targets';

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

function changeAt(value: unknown, index: number): Parsed<TargetChange> {
	const where = `targets[${String(index)}]`;
	return Result.gen(function* () {
		const object = yield* fieldsAt(value, ['categoryId', 'target'], where);
		const categoryId = yield* textAt(object.categoryId, `${where}.categoryId`);
		if (object.target === undefined)
			return yield* problem(`${where}.target must be a Target or null.`);
		return { categoryId, target: yield* targetAt(object.target, `${where}.target`) };
	});
}

function changesOf(value: unknown): Parsed<TargetChange[]> {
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
		return yield* Result.all(targets.map((item: unknown, index) => changeAt(item, index)));
	});
}

export function parseTargetChanges(text: string): TargetChange[] | Refusal {
	return answered(Result.flatMap(bodyOf(text), changesOf));
}
