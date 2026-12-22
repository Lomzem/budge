import { isIsoDate } from '../../src/lib/shared/domain/date';
import { MAX_CENTS } from '../../src/lib/shared/domain/money';
import { publicError } from './errors';

export function requireName(name: string): string {
	const trimmed = name.trim();
	if (trimmed === '')
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'required',
			field: 'name',
			message: 'Enter a name.'
		});
	return trimmed;
}

export function requireSafeCents(amount: number): number {
	if (!Number.isSafeInteger(amount))
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_amount',
			field: 'amount',
			message: 'Enter an amount in cents.'
		});
	return amount;
}

export function requireCents(amount: number): number {
	requireSafeCents(amount);
	if (Math.abs(amount) > MAX_CENTS)
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_amount',
			field: 'amount',
			meta: { atMostCents: MAX_CENTS },
			message: 'Enter an amount under $10 billion.'
		});
	return amount;
}

const HOUR = 60 * 60 * 1000;

const DEVICE_DATE_LOOKS_WRONG =
	"Your device's date looks wrong. Set its date and time, then try again.";

export function requireTodaySomewhere(
	today: string,
	now: number,
	refusal = DEVICE_DATE_LOOKS_WRONG
): void {
	const dateAt = (time: number) => new Date(time).toISOString().slice(0, 10);
	if (today < dateAt(now - 12 * HOUR) || today > dateAt(now + 14 * HOUR)) {
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_date',
			field: 'deviceDate',
			message: refusal
		});
	}
}

export function requireIsoDate(date: string) {
	if (!isIsoDate(date))
		throw publicError({
			code: 'INVALID_INPUT',
			reason: 'invalid_date',
			field: 'date',
			message: 'Enter a real date.'
		});
}
