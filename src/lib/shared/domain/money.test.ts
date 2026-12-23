import { describe, expect, test } from 'vitest';

import {
	centsToInput,
	composeAssignmentIntent,
	formatAssignmentIntent,
	formatCents,
	insertOperator,
	toggleSign,
	parseAssigned,
	parseAssignmentIntent,
	parseCents
} from './money';

describe('parseCents', () => {
	test.each([
		['12.34', 1234],
		['12', 1200],
		['12.5', 1250],
		['.75', 75],
		['0', 0],
		['-0', 0],
		['1,234.56', 123456],
		['$1,234.56', 123456],
		['  42.10 ', 4210],
		['-3.07', -307],
		['−3.07', -307]
	])('reads %j as %i cents', (text, cents) => {
		expect(parseCents(text)).toBe(cents);
	});

	test.each(['', '   ', 'abc', '12.345', '1.2.3', '12-', '--1', '1e5', '99999999999999999'])(
		'rejects %j',
		(text) => {
			expect(parseCents(text)).toBeUndefined();
		}
	);
});

describe('parseAssigned', () => {
	test.each([
		['120', 120],
		['42', 42],
		['100+20', 120],
		['120.00 - 20.50', 99.5],
		['$1,000+$1', 1001],
		['+5', 115],
		['+5+2.50', 117.5],
		['-5', 105],
		['−10.25', 99.75],
		['-10+2.5', 102.5],
		['+$1,000', 1110],
		['=0', 0],
		['=150', 150],
		['=25.50', 25.5],
		['=-50', -50],
		['=120/3', 40],
		['120/3', 40],
		['25*4', 100],
		['100+25*4', 200],
		['+120/3', 150],
		['100/3', 33.33],
		['=0.50*0.29', 0.15],
		['=-0.50*0.29', -0.15],
		['0.01/2+0.01/2', 0.01],
		['=0.01/2+0.01/2', 0.01]
	])('reads %j against a saved 110.00 as %d dollars', (text, dollars) => {
		expect(parseAssigned(text, 11_000)).toBe(Math.round(dollars * 100));
	});

	test.each([
		'',
		'+',
		'++5',
		'+abc',
		'-',
		'=',
		'==5',
		'100+',
		'5++5',
		'5+abc',
		'120/0',
		'120/0.00',
		'120/',
		'*5',
		'120**2',
		'1.2.3+1',
		'=90071992547409.91*2',
		'90071992547409.91+0.02-90071992547409.91'
	])('rejects %j', (text) => {
		expect(parseAssigned(text, 11_000)).toBeUndefined();
	});
});

test.each([
	['-20.00+5', -2000, -1500],
	['−20.00−5', -2000, -2500],
	['-20.00+20', -2000, 0],
	['100.00-100', 10000, 0],
	['-5+2', -2000, -2300],
	['+5', -2000, -1500]
] as const)('applies %s to the saved assignment once', (text, saved, expected) => {
	expect(parseAssigned(text, saved)).toBe(expected);
});

describe('editing an amount', () => {
	test.each([
		['100.00', 0, 6, '−', '100.00−', 7],
		['−20.00', 0, 6, '+', '−20.00+', 7],
		['+7.00', 0, 5, '-', '+7.00-', 6],
		['10−', 3, 3, '+', '10+', 3],
		['10+', 0, 3, '-', '10-', 3],
		['10-20', 2, 3, '+', '10+20', 3],
		['105', 2, 2, '−', '10−5', 3],
		['', 0, 0, '+', '+', 1]
	] as const)('inserts %s at %i..%i with %s', (text, start, end, op, value, caret) => {
		expect(insertOperator(text, start, end, op)).toEqual({ value, caret });
	});

	test('an edited saved amount stays absolute and an equal queued debit stays relative', () => {
		expect(parseAssigned('−21.00+5', -2_000, true)).toBe(-1_600);
		expect(parseAssigned('−20.00+5', -2_000, false)).toBe(-3_500);
	});

	test.each([
		['', '−'],
		['−', ''],
		['-1,200.50', '1,200.50'],
		['12.', '−12.'],
		['−0.00', '0.00']
	])('toggles the sign of %j without changing the digits', (input, expected) => {
		expect(toggleSign(input)).toBe(expected);
	});
});

describe('formatCents', () => {
	test.each([
		[123456, '$1,234.56'],
		[5, '$0.05'],
		[0, '$0.00'],
		[-45000, '−$450.00']
	])('shows %i cents as %s', (cents, text) => {
		expect(formatCents(cents)).toBe(text);
	});
});

describe('centsToInput', () => {
	test.each([
		[15_000, '150.00'],
		[-500, '-5.00'],
		[0, '0.00'],
		[-0, '0.00'],
		[5, '0.05'],
		[123_456, '1234.56']
	])('formats %i cents as %s', (cents, text) => {
		expect(centsToInput(cents)).toBe(text);
	});
});

describe('assignment intent', () => {
	test('composes chained relative and absolute intents', () => {
		expect(parseAssignmentIntent('+7')).toEqual({ kind: 'delta', amount: 700 });
		const plus7 = { kind: 'delta', amount: 700 } as const;
		const plus3 = { kind: 'delta', amount: 300 } as const;
		const set410 = { kind: 'set', amount: 41000 } as const;
		expect(composeAssignmentIntent(plus7, plus3)).toEqual({ kind: 'delta', amount: 1000 });
		expect(composeAssignmentIntent(set410, plus3)).toEqual({ kind: 'set', amount: 41300 });
		expect(composeAssignmentIntent(plus7, set410)).toEqual({ kind: 'set', amount: 41000 });
		expect(
			composeAssignmentIntent(
				{ kind: 'delta', amount: Number.MAX_SAFE_INTEGER },
				{ kind: 'delta', amount: 1 }
			)
		).toBeUndefined();
	});

	test('formats queued intents back into round-trippable editable values', () => {
		const cases = [
			[{ kind: 'delta', amount: 700 } as const, '+7.00'],
			[{ kind: 'delta', amount: -300 } as const, '−3.00'],
			[{ kind: 'set', amount: 41000 } as const, '410.00'],
			[{ kind: 'set', amount: -9000 } as const, '0−90.00']
		] as const;
		for (const [intent, text] of cases) {
			expect(formatAssignmentIntent(intent)).toBe(text);
			expect(parseAssignmentIntent(text)).toEqual(intent);
		}
	});
});
