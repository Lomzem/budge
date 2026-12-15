import { expect, test } from 'vitest';
import medians from '../../e2e/median-ms.json';
import { partition, readPassed } from '../../e2e/shards';

test('all ten shards cover exactly the discovered journeys, including new names', () => {
	const names = Array.from({ length: 21 }, (_, index) => 'feature/case-' + String(index));
	const shards = Array.from({ length: 10 }, (_, index) => partition(names, index + 1));
	expect(shards.flat().sort()).toEqual(names.toSorted());
	expect(shards.map((list) => list.length).sort()).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2, 3]);
});

test.each([2, 3, 4])(
	'each shard assigns every journey once, heaviest first, across %i workers',
	(workers) => {
		const durations = new Map(Object.entries(medians));
		const time = (group: string[]) =>
			group.reduce((ms, name) => ms + (durations.get(name) ?? 0), 0);
		const assigned: string[] = [];
		for (let id = 1; id <= 10; id++) {
			const names = partition([...durations.keys()], id);
			const groups = Array.from({ length: workers }, (_, i) =>
				partition(names, i + 1, { workers })
			);
			const times = groups.map(time);
			expect(Math.min(...times)).toBeGreaterThan(0);
			expect(times).toEqual(times.toSorted((a, b) => b - a));
			expect(groups.flat().sort()).toEqual(names.toSorted());
			assigned.push(...groups.flat());
		}
		expect(assigned.sort()).toEqual([...durations.keys()].sort());
	}
);

test('a shard accepts each assigned journey once, in any order', () => {
	const selected = ['feature/a', 'feature/b'];
	expect(readPassed(selected, '[["feature/b",21],["feature/a",15]]')).toEqual([
		['feature/b', 21],
		['feature/a', 15]
	]);
	for (const invalid of [
		'[]',
		'[["feature/a",15]]',
		'[["feature/a",15],["feature/a",21]]',
		'[["feature/a",15],["feature/c",21]]',
		'[["feature/a",15],["feature/b",0]]',
		'[["feature/a",15],["feature/b",21,"extra"]]'
	]) {
		expect(() => readPassed(selected, invalid)).toThrow(/journey results/);
	}
});
