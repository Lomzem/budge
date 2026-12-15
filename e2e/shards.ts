import medians from './median-ms.json';

const durations: Readonly<Record<string, number>> = medians;

function workerCount(workers: number, journeys: number) {
	if (!Number.isSafeInteger(workers) || workers < 1 || workers > journeys)
		throw new Error('Invalid worker count.');
	return workers;
}

export function partition(names: string[], shard: number, workerPartition?: { workers: number }) {
	if (
		!Array.isArray(names) ||
		new Set(names).size !== names.length ||
		names.some((name) => typeof name !== 'string' || !/^[\w-]+\/[\w-]+$/.test(name))
	)
		throw new Error('Invalid journey inventory or shard.');
	const count = workerPartition ? workerCount(workerPartition.workers, names.length) : 10;
	const bins = Array.from({ length: count }, () => ({ names: [] as string[], time: 0 }));
	if (!Number.isInteger(shard) || !bins[shard - 1])
		throw new Error('Invalid journey inventory or shard.');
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
	if (workerPartition) bins.sort((a, b) => b.time - a.time);
	const selected = bins[shard - 1]?.names;
	if (!selected?.length) throw new Error('Empty journey shard.');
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
