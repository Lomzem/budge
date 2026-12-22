import medians from './median-ms.json' with { type: 'json' };

const durations: Readonly<Record<string, number>> = medians;

const known = Object.values(durations).toSorted((a, b) => a - b);
const typical = known[Math.floor(known.length / 2)] ?? 1;

function weight(name: string) {
	return durations[name] ?? typical;
}

export function heaviestFirst(a: string, b: string) {
	return weight(b) - weight(a) || (a < b ? -1 : 1);
}

export function partition(names: string[], shard: number) {
	if (
		!Array.isArray(names) ||
		new Set(names).size !== names.length ||
		names.some((name) => typeof name !== 'string' || !/^[\w-]+\/[\w-]+$/.test(name))
	)
		throw new Error('Invalid journey inventory or shard.');
	const bins = Array.from({ length: 10 }, () => ({ names: [] as string[], time: 0 }));
	for (const name of names.toSorted(heaviestFirst)) {
		const lightest = bins.reduce((a, b) => (a.time <= b.time ? a : b));
		lightest.names.push(name);
		lightest.time += weight(name);
	}
	const selected = bins[shard - 1]?.names;
	if (!Number.isInteger(shard) || !selected) throw new Error('Invalid journey inventory or shard.');
	if (!selected.length) throw new Error('Empty journey shard.');
	return selected;
}

export function readPassed(selected: string[], json: string) {
	const results: unknown = JSON.parse(json);
	const missing = new Set(selected);
	const passed: [string, number][] = [];
	if (!Array.isArray(results)) throw new Error('Invalid journey results.');
	for (const row of results) {
		if (
			!Array.isArray(row) ||
			row.length !== 2 ||
			typeof row[0] !== 'string' ||
			!missing.delete(row[0]) ||
			typeof row[1] !== 'number' ||
			!Number.isSafeInteger(row[1]) ||
			row[1] < 1
		)
			throw new Error('Invalid journey results.');
		passed.push([row[0], row[1]]);
	}
	if (missing.size) throw new Error('Incomplete journey results.');
	return passed;
}
