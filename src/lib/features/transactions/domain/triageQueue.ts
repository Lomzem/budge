export interface Card<Id extends string = string> {
	readonly id: Id;
	readonly payeeId: string | null;
}

export interface TriageQueue<Id extends string = string> {
	readonly current: { readonly id: Id; readonly revisiting: boolean } | undefined;
	readonly skipped: ReadonlySet<Id>;
	readonly refused: ReadonlyMap<Id, string>;
	readonly trail: readonly Id[];
}

function without<Id extends string>(ids: ReadonlySet<Id>, id: Id): ReadonlySet<Id> {
	return new Set([...ids].filter((other) => other !== id));
}

function forgiven<Id extends string>(refused: ReadonlyMap<Id, string>, id: Id) {
	return new Map([...refused].filter(([other]) => other !== id));
}

function showNext<Id extends string>(
	queue: TriageQueue<Id>,
	open: readonly Card<Id>[],
	payeeId: string | null
): TriageQueue<Id> {
	const left = queue.current?.id;
	const others = open.filter((card) => card.id !== left);
	const fresh = others.filter((card) => !queue.skipped.has(card.id));
	const next =
		others.find((card) => queue.refused.has(card.id)) ??
		fresh.find((card) => payeeId !== null && card.payeeId === payeeId) ??
		fresh[0];
	return {
		...queue,
		current: next && { id: next.id, revisiting: false },
		trail: queue.trail.filter((id) => id !== next?.id)
	};
}

function leaving<Id extends string>(queue: TriageQueue<Id>): TriageQueue<Id> {
	const { current } = queue;
	if (current === undefined) return queue;
	return {
		...queue,
		skipped: without(queue.skipped, current.id),
		refused: forgiven(queue.refused, current.id),
		trail: [...queue.trail.filter((id) => id !== current.id), current.id]
	};
}

export function start<Id extends string>(open: readonly Card<Id>[]): TriageQueue<Id> {
	const untouched: TriageQueue<Id> = {
		current: undefined,
		skipped: new Set(),
		refused: new Map(),
		trail: []
	};
	return showNext(untouched, open, null);
}

export function settle<Id extends string>(
	queue: TriageQueue<Id>,
	open: readonly Card<Id>[]
): TriageQueue<Id> {
	const { current } = queue;
	if (current?.revisiting === true || open.some((card) => card.id === current?.id)) return queue;
	const next = showNext(queue, open, null);
	return next.current === current ? queue : next;
}

export function advance<Id extends string>(
	queue: TriageQueue<Id>,
	open: readonly Card<Id>[],
	pickedPayeeId: string | null
): TriageQueue<Id> {
	return showNext(leaving(queue), open, pickedPayeeId);
}

export function skip<Id extends string>(
	queue: TriageQueue<Id>,
	open: readonly Card<Id>[]
): TriageQueue<Id> {
	const { current } = queue;
	if (current === undefined) return queue;
	const left = leaving(queue);
	const stillOpen = open.some((card) => card.id === current.id);
	const skipped = stillOpen ? new Set([...left.skipped, current.id]) : left.skipped;
	return showNext({ ...left, skipped }, open, null);
}

export function refuse<Id extends string>(
	queue: TriageQueue<Id>,
	id: Id,
	reason: string
): TriageQueue<Id> {
	return {
		...queue,
		skipped: without(queue.skipped, id),
		refused: new Map([...queue.refused, [id, reason]])
	};
}

export function back<Id extends string>(queue: TriageQueue<Id>): TriageQueue<Id> {
	const previous = queue.trail.at(-1);
	if (previous === undefined) return queue;
	return {
		...queue,
		current: { id: previous, revisiting: true },
		trail: queue.trail.slice(0, -1)
	};
}
