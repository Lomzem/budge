import { expect, test } from 'vitest';
import medians from '../../e2e/median-ms.json';
import { heaviestFirst, partition, readPassed } from '../../e2e/shards';

test('all ten shards cover exactly the discovered journeys, including new names', () => {
	const names = Array.from({ length: 21 }, (_, index) => 'feature/case-' + String(index));
	const shards = Array.from({ length: 10 }, (_, index) => partition(names, index + 1));
	expect(shards.flat().sort()).toEqual(names.toSorted());
	expect(shards.map((list) => list.length).sort()).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2, 3]);
});

test('every journey runs in one shard, heaviest first, and unmeasured journeys rank as typical', () => {
	const durations = new Map(Object.entries(medians));
	const names = [...durations.keys()];
	const shards = Array.from({ length: 10 }, (_, index) => partition(names, index + 1));
	expect(shards.flat().sort()).toEqual(names.toSorted());
	for (const shard of shards) {
		const times = shard.map((name) => durations.get(name) ?? 0);
		expect(times).toEqual(times.toSorted((a, b) => b - a));
	}
	const queue = ['new/b', 'transfers/import-link', 'shell/cold-start', 'new/a'];
	expect(queue.sort(heaviestFirst)).toEqual([
		'transfers/import-link',
		'new/a',
		'new/b',
		'shell/cold-start'
	]);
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
