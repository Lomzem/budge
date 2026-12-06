import { describe, expect, test } from 'vitest';

import {
	composeAssignmentIntent,
	formatAssignmentIntent,
	formatCents,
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
		['+$1,000', 1110]
	])('reads %j against a saved 110.00 as %d dollars', (text, dollars) => {
		expect(parseAssigned(text, 11_000)).toBe(dollars * 100);
	});

	test.each([
		'',
		'+',
		'++5',
		'+abc',
		'-',
		'100+',
		'5++5',
		'5+abc',
		'1.2.3+1',
		'90071992547409.91+0.02-90071992547409.91'
	])('rejects %j', (text) => {
		expect(parseAssigned(text, 11_000)).toBeUndefined();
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
