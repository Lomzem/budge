import { expect, test } from 'vitest';
import medians from '../../e2e/median-ms.json';
import { partition, readPassed } from '../../e2e/shards';

test('all ten shards cover exactly the discovered journeys, including new names', () => {
	const names = Array.from({ length: 21 }, (_, index) => 'feature/case-' + String(index));
	const shards = Array.from({ length: 10 }, (_, index) => partition(names, index + 1));
	expect(shards.flat().sort()).toEqual(names.toSorted());
	expect(shards.map((list) => list.length).sort()).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2, 3]);
});

test('each shard gives the first worker the heavier share without repeating a journey', () => {
	const durations = new Map(Object.entries(medians));
	const time = (group: string[]) => group.reduce((ms, name) => ms + (durations.get(name) ?? 0), 0);
	for (let id = 1; id <= 10; id++) {
		const names = partition([...durations.keys()], id);
		const first = partition(names, 1, 2);
		const second = partition(names, 2, 2);
		expect([...first, ...second].sort()).toEqual(names.toSorted());
		expect(time(second)).toBeGreaterThan(0);
		expect(time(first)).toBeGreaterThanOrEqual(time(second));
	}
});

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
