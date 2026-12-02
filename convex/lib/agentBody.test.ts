import { Result } from 'effect';
import { describe, expect, test } from 'vitest';

import { centsAt, positiveCentsAt } from './agentBody';
import { MAX_CENTS } from './input';

const parsed = (result: Result.Result<number, string>) =>
	Result.isSuccess(result) ? { cents: result.success } : { refused: result.failure };

describe('a dollar amount', () => {
	test.each([
		[0.29, 29],
		[19.99, 1_999],
		[-19.99, -1_999],
		[1.1, 110],
		[MAX_CENTS / 100, MAX_CENTS],
		[-MAX_CENTS / 100, -MAX_CENTS]
	])('%d dollars is %d cents', (dollars, cents) => {
		expect(parsed(centsAt(dollars, 'amount'))).toEqual({ cents });
	});

	test('-0 dollars is 0 cents, not -0', () => {
		const result = centsAt(-0, 'amount');
		expect(Result.isSuccess(result) && Object.is(result.success, 0)).toBe(true);
	});

	test.each([
		[10.005, 'amount must be whole cents.'],
		[1.005, 'amount must be whole cents.'],
		[0.001, 'amount must be whole cents.'],
		[(MAX_CENTS + 1) / 100, 'amount must be from -10000000000 to 10000000000 dollars.'],
		[-(MAX_CENTS + 1) / 100, 'amount must be from -10000000000 to 10000000000 dollars.'],
		[Number.POSITIVE_INFINITY, 'amount must be a dollar amount.'],
		[Number.NaN, 'amount must be a dollar amount.'],
		['5', 'amount must be a dollar amount.']
	])('%s is refused', (dollars, refused) => {
		expect(parsed(centsAt(dollars, 'amount'))).toEqual({ refused });
	});

	test.each([0, -0, -0.01])('%d is refused where an amount must be above zero', (dollars) => {
		expect(parsed(positiveCentsAt(dollars, 'amount'))).toEqual({
			refused: 'amount must be above 0 dollars.'
		});
	});
});
