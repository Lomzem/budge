export function partition(names: string[], durations: Record<string, number>, shard: number) {
	const bins = Array.from({ length: 10 }, () => ({ names: [] as string[], time: 0 }));
	if (
		!Number.isInteger(shard) ||
		!bins[shard - 1] ||
		new Set(names).size !== names.length ||
		names.some((name) => !/^[\w-]+\/[\w-]+$/.test(name))
	)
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
	const selected = bins[shard - 1]?.names;
	if (!selected?.length) throw new Error('Empty journey shard.');
	return selected;
}
