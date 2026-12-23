interface Identified {
	readonly _id: string;
}

interface HeldRow<R> {
	readonly section: string;
	readonly snapshot: R | undefined;
}

export interface Section<R> {
	readonly label: string;
	readonly rows: readonly R[];
}

export interface HeldOrder<R extends Identified> {
	readonly order: readonly string[];
	readonly rows: ReadonlyMap<string, HeldRow<R>>;
}

export function emptyHeldOrder<R extends Identified>(): HeldOrder<R> {
	return { order: [], rows: new Map() };
}

export function hold<R extends Identified>(
	held: HeldOrder<R>,
	listed: readonly Identified[],
	row: R,
	section: string
): HeldOrder<R> {
	const kept = held.rows.get(row._id)?.section ?? section;
	return {
		order: listed.map(({ _id }) => _id),
		rows: new Map([...held.rows, [row._id, { section: kept, snapshot: row }]])
	};
}

export function resnapshot<R extends Identified>(
	held: HeldOrder<R>,
	id: string,
	change: (snapshot: R) => R | undefined
): HeldOrder<R> {
	const row = held.rows.get(id);
	if (row?.snapshot === undefined) return held;
	const snapshot = change(row.snapshot);
	return { ...held, rows: new Map([...held.rows, [id, { ...row, snapshot }]]) };
}

export function release<R extends Identified>(held: HeldOrder<R>, id: string): HeldOrder<R> {
	if (!held.rows.has(id)) return held;
	return { ...held, rows: new Map([...held.rows].filter(([other]) => other !== id)) };
}

function placeFor(order: readonly string[], id: string, placed: readonly Identified[]) {
	const at = order.indexOf(id);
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
	if (held.rows.size === 0) return sections;
	const live = new Map(sections.flatMap(({ rows }) => rows.map((row) => [row._id, row] as const)));
	return sections.map(({ label, rows }) => {
		const placed = rows.filter((row) => !held.rows.has(row._id));
		for (const id of held.order) {
			const entry = held.rows.get(id);
			if (entry?.section !== label) continue;
			const row = live.get(id) ?? (showsSnapshots ? entry.snapshot : undefined);
			if (row !== undefined) placed.splice(placeFor(held.order, id, placed), 0, row);
		}
		return { label, rows: placed };
	});
}
