import { describe, expect, it } from 'vitest';

import { swipeOf } from './swipe';

describe('swipeOf', () => {
	it('reads a long sideways move', () => {
		expect(swipeOf(-64, 0)).toBe('left');
		expect(swipeOf(64, 40)).toBe('right');
	});

	it('ignores a move that is short or mostly vertical', () => {
		expect(swipeOf(-63, 0)).toBeUndefined();
		expect(swipeOf(90, 60)).toBeUndefined();
		expect(swipeOf(-90, -200)).toBeUndefined();
	});
});
