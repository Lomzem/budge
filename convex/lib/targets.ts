import { v, type Infer } from 'convex/values';

import { isRepeatInterval, MAX_REPEAT_MONTHS } from '../../src/lib/features/budget/domain/budget';
import { isIsoDate } from '../../src/lib/shared/domain/date';
import { requireCents } from './input';
import { publicError } from './publicError';

export const targetValidator = v.union(
	v.object({
		kind: v.literal('monthly'),
		amount: v.number(),
		mode: v.union(v.literal('refill'), v.literal('setAside')),

		dueDay: v.optional(v.number())
	}),
	v.object({
		kind: v.literal('byDate'),
		amount: v.number(),
		firstDate: v.string(),
		everyMonths: v.optional(v.number())
	})
);

export type StoredTarget = Infer<typeof targetValidator>;

export function requireTarget(target: StoredTarget): StoredTarget {
	const amount = requireCents(target.amount);
	if (amount <= 0) throw publicError('INVALID_INPUT', 'Enter an amount above zero.');
	if (target.kind === 'monthly') {
		const { dueDay } = target;
		if (dueDay !== undefined && !(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31)) {
			throw publicError('INVALID_INPUT', 'Pick a due day from 1 to 31.');
		}
		return dueDay === undefined
			? { kind: 'monthly', amount, mode: target.mode }
			: { kind: 'monthly', amount, mode: target.mode, dueDay };
	}
	if (!isIsoDate(target.firstDate)) throw publicError('INVALID_INPUT', 'Pick a date.');
	const { everyMonths } = target;
	if (everyMonths !== undefined && !isRepeatInterval(everyMonths)) {
		throw publicError('INVALID_INPUT', `Repeat every 1 to ${String(MAX_REPEAT_MONTHS)} months.`);
	}
	return everyMonths === undefined
		? { kind: 'byDate', amount, firstDate: target.firstDate }
		: { kind: 'byDate', amount, firstDate: target.firstDate, everyMonths };
}
