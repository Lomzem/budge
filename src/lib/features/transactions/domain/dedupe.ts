export function dedupeById<T extends { readonly _id: string }>(items: readonly T[]): T[] {
	const seen = new Set<string>();
	const unique: T[] = [];
	for (const item of items) {
		if (seen.has(item._id)) continue;
		seen.add(item._id);
		unique.push(item);
	}
	return unique;
}
