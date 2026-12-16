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

const SCALAR = /^(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?|\.(\d+))$/;

function parseScalar(text: string): number | undefined {
	if (!SCALAR.test(text)) return undefined;
	const value = Number(text.replaceAll(',', ''));
	return Number.isFinite(value) ? value : undefined;
}

function applyFactor(value: number, operator: string, text: string): number | undefined {
	const scalar = parseScalar(text);
	if (scalar === undefined || (operator === '/' && scalar === 0)) return undefined;
	const next = operator === '*' ? value * scalar : value / scalar;
	return Number.isFinite(next) && Math.abs(next) <= Number.MAX_SAFE_INTEGER ? next : undefined;
}

const PRODUCT = /^[^*/]+(?:[*/][^*/]+)*$/;

function parseProductTerm(text: string): number | undefined {
	if (!PRODUCT.test(text)) return undefined;
	let value: number | undefined;
	for (const [, operator = '', factor = ''] of text.matchAll(/([*/]?)([^*/]+)/g)) {
		const trimmed = factor.trim();
		if (operator === '') value = parseCents(trimmed);
		else if (value !== undefined) value = applyFactor(value, operator, trimmed);
		if (value === undefined) return undefined;
	}
	if (value === undefined) return undefined;
	const rounded = Math.round(value) || 0;
	return Number.isSafeInteger(rounded) ? rounded : undefined;
}

const SUM = /^[-−]?[^+\-−]+(?:[+\-−][^+\-−]+)*$/;

function parseCentsSum(text: string): number | undefined {
	const trimmed = text.trim();
	if (!SUM.test(trimmed)) return undefined;
	let total = 0;
	for (const [, operator, term = ''] of trimmed.matchAll(/([+\-−]?)([^+\-−]+)/g)) {
		const cents = parseProductTerm(term.trim());
		if (cents === undefined) return undefined;
		total += operator === '' || operator === '+' ? cents : -cents;
		if (!Number.isSafeInteger(total)) return undefined;
	}
	return total;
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

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatCents(cents: number): string {
	const text = dollars.format(Math.abs(cents) / 100);
	return cents < 0 ? `−${text}` : text;
}
