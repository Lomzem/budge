interface Identified {
	readonly _id: string;
}

export interface Section<R> {
	readonly label: string;
	readonly rows: readonly R[];
}

export interface HeldOrder<R extends Identified> {
	readonly orders: ReadonlyMap<string, readonly string[]>;
	readonly snapshots: ReadonlyMap<string, R | undefined>;
}

export function emptyHeldOrder<R extends Identified>(): HeldOrder<R> {
	return { orders: new Map(), snapshots: new Map() };
}

export function hold<R extends Identified>(
	held: HeldOrder<R>,
	shown: readonly Section<Identified>[],
	row: R
): HeldOrder<R> {
	return {
		orders: new Map(shown.map(({ label, rows }) => [label, rows.map(({ _id }) => _id)])),
		snapshots: new Map([...held.snapshots, [row._id, row]])
	};
}

export function resnapshot<R extends Identified>(
	held: HeldOrder<R>,
	id: string,
	change: (snapshot: R) => R | undefined
): HeldOrder<R> {
	const snapshot = held.snapshots.get(id);
	if (snapshot === undefined) return held;
	return { ...held, snapshots: new Map([...held.snapshots, [id, change(snapshot)]]) };
}

export function release<R extends Identified>(held: HeldOrder<R>, id: string): HeldOrder<R> {
	if (!held.snapshots.has(id)) return held;
	return { ...held, snapshots: new Map([...held.snapshots].filter(([other]) => other !== id)) };
}

function placeFor(order: readonly string[], at: number, placed: readonly Identified[]) {
	const positions = new Map(placed.map((row, index) => [row._id, index]));
	const before = order.slice(0, at).findLast((other) => positions.has(other));
	if (before !== undefined) return (positions.get(before) ?? 0) + 1;
	const after = order.slice(at + 1).find((other) => positions.has(other));
	return after === undefined ? 0 : (positions.get(after) ?? 0);
}

export function arrange<R extends Identified>(
	held: HeldOrder<R>,
	sections: readonly Section<R>[],
	showsSnapshots: boolean
): readonly Section<R>[] {
	if (held.snapshots.size === 0) return sections;
	const live = new Map(sections.flatMap(({ rows }) => rows.map((row) => [row._id, row] as const)));
	return sections.map(({ label, rows }) => {
		const placed = rows.filter((row) => !held.snapshots.has(row._id));
		const order = held.orders.get(label) ?? [];
		for (const [at, id] of order.entries()) {
			if (!held.snapshots.has(id)) continue;
			const row = live.get(id) ?? (showsSnapshots ? held.snapshots.get(id) : undefined);
			if (row !== undefined) placed.splice(placeFor(order, at, placed), 0, row);
		}
		return { label, rows: placed };
	});
}
