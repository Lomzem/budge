import { expect, test, vi } from 'vitest';
import medians from '../../e2e/median-ms.json';
import { workerGroups } from '../../e2e/shards';

vi.mock('../../e2e/median-ms.json', () => ({
	default: { 'case/a': 9, 'case/b': 8, 'case/c': 7, 'case/d': 6, 'case/e': 5 }
}));

test.each([
	{ workers: 2, totals: [15, 9] },
	{ workers: 3, totals: [13, 9, 8] },
	{ workers: 4, totals: [11, 9, 8, 7] }
])(
	'orders $workers workers by total weight when the last group becomes the heaviest',
	({ workers, totals }) => {
		const durations = new Map(Object.entries(medians));
		const names = [...durations.keys()].slice(0, workers + 1);
		const groups = workerGroups(names, workers);
		expect(groups.flat().sort()).toEqual(names);
		expect(
			groups.map((group) => group.reduce((ms, name) => ms + (durations.get(name) ?? 0), 0))
		).toEqual(totals);
	}
);
