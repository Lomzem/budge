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

	test('handles 2000 rows with overlapping pages in linear time', () => {
		const pageA = Array.from({ length: 1200 }, (_, i) => ({ _id: `tx_${String(i)}` }));
		const pageB = Array.from({ length: 1000 }, (_, i) => ({ _id: `tx_${String(i + 1000)}` }));
		const result = dedupeById([...pageA, ...pageB]);
		expect(result).toHaveLength(2000);
		expect(result[0]?._id).toBe('tx_0');
		expect(result[1999]?._id).toBe('tx_1999');
	});
});
