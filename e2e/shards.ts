import medians from './median-ms.json';

const durations: Readonly<Record<string, number>> = medians;

function balance(names: string[], count: number) {
	if (
		!Array.isArray(names) ||
		new Set(names).size !== names.length ||
		names.some((name) => typeof name !== 'string' || !/^[\w-]+\/[\w-]+$/.test(name))
	)
		throw new Error('Invalid journey inventory or shard.');
	const bins = Array.from({ length: count }, () => ({ names: [] as string[], time: 0 }));
	const samples = names
		.map((name) => durations[name])
		.filter((n): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0)
		.sort((a, b) => a - b);
	const fallback = samples[Math.floor(samples.length / 2)] ?? 1;
	function weight(name: string) {
		const n = durations[name];
		return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : fallback;
	}
	for (const name of names.toSorted((a, b) => weight(b) - weight(a))) {
		const lightest = bins.reduce((a, b) => (a.time <= b.time ? a : b));
		lightest.names.push(name);
		lightest.time += weight(name);
	}
	return bins;
}

export function partition(names: string[], shard: number) {
	const selected = balance(names, 10)[shard - 1]?.names;
	if (!Number.isInteger(shard) || !selected) throw new Error('Invalid journey inventory or shard.');
	if (!selected.length) throw new Error('Empty journey shard.');
	return selected;
}

export function workerGroups(names: string[], workers: number) {
	if (!Number.isSafeInteger(workers) || workers < 1 || workers > names.length)
		throw new Error('Invalid worker count.');
	return balance(names, workers)
		.sort((a, b) => b.time - a.time)
		.map((bin) => bin.names);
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
