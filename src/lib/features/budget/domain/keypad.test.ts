import { describe, expect, test } from 'vitest';

import { parseAssigned, type AssignmentIntent } from '../../../shared/domain/money';

import { displayed, keypadKeyFor, press, type KeypadEntry, type KeypadKey } from './keypad';

interface Start {
	readonly name: string;
	readonly text: string;
	readonly saved: number;
	readonly queued?: AssignmentIntent;
}

const STARTS: readonly Start[] = [
	{ name: 'a positive amount', text: '380.00', saved: 38_000 },
	{ name: 'zero', text: '0.00', saved: 0 },
	{ name: 'a negative amount', text: '−20.00', saved: -2_000 },
	{ name: 'a comma-grouped amount', text: '1,000.00', saved: 100_000 },
	{
		name: 'a queued addition',
		text: '+20.00',
		saved: 5_500,
		queued: { kind: 'delta', amount: 2_000 }
	},
	{
		name: 'a queued negative amount',
		text: '0−20.00',
		saved: 5_500,
		queued: { kind: 'set', amount: -2_000 }
	}
];

function pressAll(text: string, keys: readonly KeypadKey[]) {
	return keys.reduce<KeypadEntry>((entry, key, index) => press(entry, index === 0, key), {
		text,
		trailing: null
	});
}

type Fraction = readonly [num: bigint, den: bigint];

const isSign = (token: string | undefined) => token !== undefined && '+−*/'.includes(token);

function tokensOf(text: string) {
	return text.replaceAll(',', '').match(/[+−*/]|[\d.]+/g) ?? [];
}

function pressTokens(tokens: string[] | null, start: string, key: KeypadKey): string[] {
	if (key === 'clear') return ['0'];
	if (key === 'delete') return tokens === null ? ['0'] : eraseToken(tokens);
	if (isSign(key)) {
		const kept = tokens ?? tokensOf(start);
		const operands = isSign(kept.at(-1)) ? kept.slice(0, -1) : kept;
		return [...operands.map((operand) => operand.replace(/\.$/, '')), key];
	}
	return typeInto(tokens ?? ['0'], key);
}

function eraseToken(tokens: string[]) {
	const rest = tokens.slice(0, -1);
	const shorter = isSign(tokens.at(-1)) ? '' : (tokens.at(-1) ?? '').slice(0, -1);
	const left = shorter === '' ? rest : [...rest, shorter];
	return left.some((token) => !isSign(token)) ? left : ['0'];
}

function typeInto(tokens: string[], key: string) {
	const last = tokens.at(-1) ?? '';
	if (isSign(last)) return [...tokens, key === '.' ? '0.' : key];
	const before = tokens.slice(0, -1);
	const isFactor = before.at(-1) === '*' || before.at(-1) === '/';
	const isFull = !isFactor && /\.\d\d$/.test(last);
	if (isFull || (key === '.' && last.includes('.'))) return tokens;
	return [...before, last === '0' && key !== '.' ? key : last + key];
}

function fractionOf(number: string): Fraction {
	const [whole = '', decimals = ''] = number.split('.');
	return [BigInt(whole + decimals), 10n ** BigInt(decimals.length)];
}

function centsOf(tokens: readonly string[], start: Start): number | undefined {
	const typed = isSign(tokens.at(-1)) ? tokens.slice(0, -1) : tokens;
	let total: Fraction = [0n, 1n];
	let term: Fraction = [0n, 1n];
	let sign = '+';
	for (const token of typed) {
		if (isSign(token)) {
			sign = token;
			continue;
		}
		const [num, den] = fractionOf(token);
		if (sign === '*') term = [term[0] * num, term[1] * den];
		else if (sign === '/') {
			if (num === 0n) return undefined;
			term = [term[0] * den, term[1] * num];
		} else {
			total = [total[0] * term[1] + term[0] * total[1], total[1] * term[1]];
			term = [sign === '−' ? -num : num, den];
		}
	}
	const num = (total[0] * term[1] + term[0] * total[1]) * 100n;
	const den = total[1] * term[1];
	const size = ((num < 0n ? -num : num) * 2n + den) / (den * 2n);
	const cents = Number(num < 0n ? -size : size) + (typed[0] === '+' ? start.saved : 0);
	return Number.isSafeInteger(cents) ? cents + 0 : undefined;
}

describe('every sequence of five keys', () => {
	const keys: readonly KeypadKey[] = ['0', '2', '7', '.', '+', '−', '*', '/', 'delete', 'clear'];

	test.each(STARTS)('from $name gives the amount the keys spell', (start) => {
		const absolute = start.queued === undefined ? start.saved < 0 : start.queued.kind === 'set';
		const wrong: string[] = [];
		let reached = 0;
		function visit(entry: KeypadEntry, tokens: string[] | null, path: readonly KeypadKey[]) {
			if (path.length === 5) return;
			for (const key of keys) {
				const next = press(entry, tokens === null, key);
				const spelled = pressTokens(tokens, start.text, key);
				const taken = [...path, key];
				const cents = parseAssigned(next.text, start.saved, absolute);
				const shown = tokensOf(displayed(next).replaceAll('×', '*').replaceAll('÷', '/'));
				reached += 1;
				if (
					cents !== centsOf(spelled, start) ||
					/[^\d]$/.test(next.text) ||
					shown.join(' ') !== spelled.join(' ')
				)
					wrong.push(
						`${taken.join(' ')}: ${next.text} is ${String(cents)}, not ${spelled.join(' ')}`
					);
				visit(next, spelled, taken);
			}
		}
		visit({ text: start.text, trailing: null }, null, []);
		expect(reached).toBe(111_110);
		expect(wrong.slice(0, 5)).toEqual([]);
	});
});

test.each<[string, string, KeypadKey[], string, string]>([
	['a digit replaces the saved amount', '380.00', ['4'], '4', '4'],
	['a decimal point starts at zero', '380.00', ['.'], '0', '0.'],
	['an operator keeps the saved amount', '380.00', ['+'], '380.00', '380.00 +'],
	['a later operator replaces the last one', '380.00', ['+', '*'], '380.00', '380.00 ×'],
	['multiplication and division show their signs', '9.00', ['/', '2', '*'], '9.00/2', '9.00 ÷ 2 ×'],
	[
		'a grouped amount erases one digit at a time',
		'1,000.00',
		['+', 'delete', 'delete', 'delete', 'delete', 'delete'],
		'100',
		'100'
	],
	[
		'clear then subtract sets a negative amount',
		'380.00',
		['clear', '−', '9', '0'],
		'0−90',
		'0 − 90'
	],
	['a third decimal of money is ignored', '380.00', ['1', '.', '2', '3', '4'], '1.23', '1.23'],
	[
		'a factor keeps every decimal',
		'9.00',
		['*', '1', '.', '2', '3', '4'],
		'9.00*1.234',
		'9.00 × 1.234'
	]
])('%s', (_, text, keys, typed, shown) => {
	const entry = pressAll(text, keys);
	expect(entry.text).toBe(typed);
	expect(displayed(entry)).toBe(shown);
});

test.each([
	['7', '7'],
	['.', '.'],
	['-', '−'],
	['*', '*'],
	['Backspace', 'delete'],
	['Delete', 'clear'],
	['Enter', undefined],
	['toString', undefined],
	['a', undefined]
])('the hardware key %s presses %s', (name, key) => {
	expect(keypadKeyFor(name)).toBe(key);
});
