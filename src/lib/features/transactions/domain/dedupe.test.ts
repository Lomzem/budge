import { describe, expect, test } from 'vitest';

import { dedupeById } from './dedupe';

describe('dedupeById', () => {
	test('preserves first-seen order and drops duplicate ids', () => {
		const rows = [
			{ _id: 'a', label: 'first-a' },
			{ _id: 'b', label: 'first-b' },
			{ _id: 'a', label: 'second-a' },
			{ _id: 'c', label: 'first-c' },
			{ _id: 'b', label: 'second-b' }
		];
		expect(dedupeById(rows)).toEqual([
			{ _id: 'a', label: 'first-a' },
			{ _id: 'b', label: 'first-b' },
			{ _id: 'c', label: 'first-c' }
		]);
	});

	test('returns an empty list for empty input', () => {
		expect(dedupeById([])).toEqual([]);
	});
});
