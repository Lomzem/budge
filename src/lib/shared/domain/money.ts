export const MAX_CENTS = 1_000_000_000_000;

const AMOUNT = /^([-−])?\$?(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d{0,2}))?$/;

export function parseCents(text: string): number | undefined {
	const match = AMOUNT.exec(text.trim());
	if (!match) return undefined;
	const [, sign, whole = '', fraction = ''] = match;
	if (whole === '' && fraction === '') return undefined;
	const cents = Number(whole.replaceAll(',', '') || '0') * 100 + Number(fraction.padEnd(2, '0'));
	if (!Number.isSafeInteger(cents)) return undefined;
	return sign && cents !== 0 ? -cents : cents;
}

interface Rational {
	readonly num: bigint;
	readonly den: bigint;
}

const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_SCALAR_DIGITS = 18;
const SCALAR = /^(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?|\.(\d+))$/;

function absBigInt(value: bigint): bigint {
	return value < 0n ? -value : value;
}

function gcd(a: bigint, b: bigint): bigint {
	let x = absBigInt(a);
	let y = absBigInt(b);
	while (y !== 0n) {
		const next = x % y;
		x = y;
		y = next;
	}
	return x === 0n ? 1n : x;
}

function reduceRational(num: bigint, den: bigint): Rational | undefined {
	if (den === 0n) return undefined;
	const normNum = den < 0n ? -num : num;
	const normDen = den < 0n ? -den : den;
	const divisor = gcd(normNum, normDen);
	const reducedNum = normNum / divisor;
	const reducedDen = normDen / divisor;
	if (absBigInt(reducedNum) > MAX_SAFE_CENTS * reducedDen) return undefined;
	return { num: reducedNum, den: reducedDen };
}

function parseScalarRational(text: string): Rational | undefined {
	const match = SCALAR.exec(text);
	if (!match) return undefined;
	const whole = (match[1] ?? '').replaceAll(',', '');
	const fraction = match[2] ?? match[3] ?? '';
	if (whole.length > MAX_SCALAR_DIGITS || fraction.length > MAX_SCALAR_DIGITS) return undefined;
	const digits = `${whole || '0'}${fraction}`;
	const den = 10n ** BigInt(fraction.length);
	return reduceRational(BigInt(digits), den);
}

function applyFactor(value: Rational, operator: string, text: string): Rational | undefined {
	const scalar = parseScalarRational(text);
	if (scalar === undefined) return undefined;
	if (operator === '*') return reduceRational(value.num * scalar.num, value.den * scalar.den);
	if (scalar.num === 0n) return undefined;
	return reduceRational(value.num * scalar.den, value.den * scalar.num);
}

function addRationals(left: Rational, right: Rational, subtract: boolean): Rational | undefined {
	const rightNum = subtract ? -right.num : right.num;
	return reduceRational(left.num * right.den + rightNum * left.den, left.den * right.den);
}

function roundHalfAwayFromZero({ num, den }: Rational): bigint {
	const negative = num < 0n;
	const absNum = negative ? -num : num;
	const quotient = absNum / den;
	const remainder = absNum % den;
	const rounded = remainder * 2n >= den ? quotient + 1n : quotient;
	return negative ? -rounded : rounded;
}

const PRODUCT = /^[^*/]+(?:[*/][^*/]+)*$/;

function parseProductTerm(text: string): Rational | undefined {
	if (!PRODUCT.test(text)) return undefined;
	let value: Rational | undefined;
	for (const [, operator = '', factor = ''] of text.matchAll(/([*/]?)([^*/]+)/g)) {
		const trimmed = factor.trim();
		if (operator === '') {
			const cents = parseCents(trimmed);
			value = cents === undefined ? undefined : { num: BigInt(cents), den: 1n };
		} else if (value !== undefined) {
			value = applyFactor(value, operator, trimmed);
		}
		if (value === undefined) return undefined;
	}
	return value;
}

const SUM = /^[-−]?[^+\-−]+(?:[+\-−][^+\-−]+)*$/;

function parseCentsSum(text: string): number | undefined {
	const trimmed = text.trim();
	if (!SUM.test(trimmed)) return undefined;
	let total: Rational = { num: 0n, den: 1n };
	for (const [, operator, term = ''] of trimmed.matchAll(/([+\-−]?)([^+\-−]+)/g)) {
		const rational = parseProductTerm(term.trim());
		if (rational === undefined) return undefined;
		const next = addRationals(total, rational, operator !== '' && operator !== '+');
		if (next === undefined) return undefined;
		total = next;
	}
	const rounded = roundHalfAwayFromZero(total);
	if (absBigInt(rounded) > MAX_SAFE_CENTS) return undefined;
	return Number(rounded) || 0;
}

export type AssignmentIntent = { kind: 'set'; amount: number } | { kind: 'delta'; amount: number };

export type Operator = '+' | '-' | '−';

export function insertOperator(value: string, start: number, end: number, operator: Operator) {
	if (start === 0 && end === value.length) start = end;
	if (start === end && end === value.length && /[+−-]$/.test(value)) start--;
	return { value: value.slice(0, start) + operator + value.slice(end), caret: start + 1 };
}

export function toggleSign(value: string) {
	return /^[-−]/.test(value) ? value.slice(1) : '−' + value;
}

function beginsWithSavedAmount(text: string, saved: number | undefined) {
	if (saved === undefined || saved >= 0) return false;
	const first = /^[-−][^+−-]+(?=[+−-])/.exec(text);
	return first !== null && parseCents(first[0]) === saved;
}

export function parseAssignmentIntent(
	text: string,
	saved?: number,
	absolute?: boolean,
	prior?: AssignmentIntent
): AssignmentIntent | undefined {
	const trimmed = text.trim();
	if (trimmed.startsWith('=')) {
		const cents = parseCentsSum(trimmed.slice(1));
		return cents === undefined ? undefined : { kind: 'set', amount: cents };
	}
	const relative = /^[+−-]/.test(trimmed) && !(absolute ?? beginsWithSavedAmount(trimmed, saved));
	const cents = parseCentsSum(relative ? `0${trimmed}` : trimmed);
	if (cents === undefined) return undefined;
	return relative
		? composeAssignmentIntent(prior, { kind: 'delta', amount: cents })
		: { kind: 'set', amount: cents };
}

export function applyAssignmentIntent(intent: AssignmentIntent, saved: number): number | undefined {
	const total = intent.kind === 'delta' ? saved + intent.amount : intent.amount;
	return Number.isSafeInteger(total) ? total : undefined;
}

export function composeAssignmentIntent(
	prior: AssignmentIntent | undefined,
	next: AssignmentIntent
): AssignmentIntent | undefined {
	if (prior === undefined || next.kind === 'set') return next;
	const amount = prior.amount + next.amount;
	if (!Number.isSafeInteger(amount)) return undefined;
	return { kind: prior.kind, amount };
}

export function formatAssignmentIntent(intent: AssignmentIntent): string {
	const plain = formatCents(intent.amount).replace('$', '');
	if (intent.kind === 'delta') return intent.amount >= 0 ? `+${plain}` : plain;
	return intent.amount < 0 ? `0${plain}` : plain;
}

export function parseAssigned(
	text: string,
	saved: number,
	absolute?: boolean,
	prior?: AssignmentIntent
): number | undefined {
	const intent = parseAssignmentIntent(text, saved, absolute, prior);
	return intent === undefined ? undefined : applyAssignmentIntent(intent, saved);
}

export function centsToInput(cents: number): string {
	const sign = cents < 0 ? '-' : '';
	const abs = Math.abs(Math.trunc(cents));
	const whole = Math.floor(abs / 100);
	const fraction = String(abs % 100).padStart(2, '0');
	return `${sign}${String(whole)}.${fraction}`;
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatCents(cents: number): string {
	const text = dollars.format(Math.abs(cents) / 100);
	return cents < 0 ? `−${text}` : text;
}
