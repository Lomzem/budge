export type BankSource = 'plaid' | 'qfx' | 'csv';

export interface BankRow {
	date: string;
	amount: number;
	bankText: string;

	sourceId?: string;
}

export interface MatchCandidate<T> {
	id: T;
	date: string;
	amount: number;
	cleared: boolean;

	linkedSources: readonly BankSource[];
	linkedFromFeed?: boolean;
}

export interface KnownRow<T> extends Pick<BankRow, 'date' | 'amount' | 'bankText'> {
	transactionId?: T;
}

export interface MatchContext<T> {
	knownImportIds: ReadonlySet<string>;

	knownRowsWithoutId?: readonly KnownRow<T>[];

	candidates: readonly MatchCandidate<T>[];
	matchImported?: boolean;
}

export type MatchDecision<T> =
	| { kind: 'skip'; alike?: T }
	| { kind: 'match'; transactionId: T; candidates?: T[] }
	| { kind: 'ask'; candidates: T[] }
	| { kind: 'new'; candidates?: T[]; alike?: T };

export const MATCH_WINDOW_DAYS = 10;

const MATCH_WINDOW_MS = MATCH_WINDOW_DAYS * 86_400_000;
const LISTED_CANDIDATES = 10;

interface Bucket<V> {
	items: V[];
	head: number;
}

interface PoolEntry<T> {
	id: T;
	date: string;
	time?: number;
}

interface RepeatIndex<T> {
	rows: readonly KnownRow<T>[];
	used: Uint8Array;
	byKey: Map<string, Bucket<number>>;
	byTx: Map<T, Bucket<number>>;
}

function pushBucket<K, V>(map: Map<K, Bucket<V>>, key: K, value: V) {
	let bucket = map.get(key);
	if (bucket === undefined) {
		bucket = { items: [], head: 0 };
		map.set(key, bucket);
	}
	bucket.items.push(value);
}

function repeatKey(row: Pick<BankRow, 'amount' | 'date' | 'bankText'>): string {
	return `${String(row.amount)}|${row.date}|${row.bankText}`;
}

function alikeKey(amount: number, date: string): string {
	return `${String(amount)}|${date}`;
}

function parseIsoTime(date: string, cache: Map<string, number>): number {
	let time = cache.get(date);
	if (time !== undefined) return time;
	if (date.length === 10 && date.charCodeAt(4) === 45 && date.charCodeAt(7) === 45) {
		const year =
			(date.charCodeAt(0) - 48) * 1000 +
			(date.charCodeAt(1) - 48) * 100 +
			(date.charCodeAt(2) - 48) * 10 +
			(date.charCodeAt(3) - 48);
		const month = (date.charCodeAt(5) - 48) * 10 + (date.charCodeAt(6) - 48);
		const day = (date.charCodeAt(8) - 48) * 10 + (date.charCodeAt(9) - 48);
		time = Date.UTC(year, month - 1, day);
	} else {
		time = Date.parse(date);
	}
	cache.set(date, time);
	return time;
}

function buildRepeatIndex<T>(
	rows: readonly KnownRow<T>[],
	noIdAmounts: ReadonlySet<number>
): RepeatIndex<T> {
	const byKey = new Map<string, Bucket<number>>();
	const byTx = new Map<T, Bucket<number>>();
	if (noIdAmounts.size === 0) {
		return { rows, used: new Uint8Array(0), byKey, byTx };
	}
	for (let i = 0; i < rows.length; i++) {
		const row = rows[i];
		if (row === undefined || !noIdAmounts.has(row.amount)) continue;
		pushBucket(byKey, repeatKey(row), i);
		if (row.transactionId !== undefined) pushBucket(byTx, row.transactionId, i);
	}
	return { rows, used: new Uint8Array(rows.length), byKey, byTx };
}

function takeRepeatFrom<T>(repeats: RepeatIndex<T>, alikeTaken: Set<T>, row: BankRow): boolean {
	const bucket = repeats.byKey.get(repeatKey(row));
	if (bucket === undefined) return false;
	while (bucket.head < bucket.items.length) {
		const index = bucket.items[bucket.head];
		bucket.head += 1;
		if (index === undefined || repeats.used[index] === 1) continue;
		repeats.used[index] = 1;
		const transactionId = repeats.rows[index]?.transactionId;
		if (transactionId !== undefined) alikeTaken.add(transactionId);
		return true;
	}
	return false;
}

function consumeRepeatByTx<T>(repeats: RepeatIndex<T>, transactionId: T) {
	const bucket = repeats.byTx.get(transactionId);
	if (bucket === undefined) return;
	while (bucket.head < bucket.items.length) {
		const index = bucket.items[bucket.head];
		bucket.head += 1;
		if (index === undefined || repeats.used[index] === 1) continue;
		repeats.used[index] = 1;
		return;
	}
}

function takeAlikeFrom<T>(
	alikesByKey: Map<string, Bucket<T>>,
	alikeTaken: Set<T>,
	repeats: RepeatIndex<T>,
	row: BankRow
): T | undefined {
	const bucket = alikesByKey.get(alikeKey(row.amount, row.date));
	if (bucket === undefined) return undefined;
	while (bucket.head < bucket.items.length) {
		const id = bucket.items[bucket.head];
		bucket.head += 1;
		if (id === undefined || alikeTaken.has(id)) continue;
		alikeTaken.add(id);
		consumeRepeatByTx(repeats, id);
		return id;
	}
	return undefined;
}

function matchPoolCandidates<T>(
	entries: readonly PoolEntry<T>[] | undefined,
	taken: ReadonlySet<T>,
	at: number,
	dateCache: Map<string, number>
): T[] {
	if (entries === undefined) return [];
	let firstId: T | undefined;
	let firstDistance = 0;
	let hasFirst = false;
	let matched: { id: T; distance: number }[] | undefined;
	for (const entry of entries) {
		if (taken.has(entry.id)) continue;
		const time = entry.time ?? (entry.time = parseIsoTime(entry.date, dateCache));
		const distance = Math.abs(time - at);
		if (distance > MATCH_WINDOW_MS) continue;
		if (!hasFirst) {
			firstId = entry.id;
			firstDistance = distance;
			hasFirst = true;
		} else {
			matched ??= [{ id: firstId as T, distance: firstDistance }];
			matched.push({ id: entry.id, distance });
		}
	}
	if (!hasFirst) return [];
	if (matched === undefined) return [firstId as T];
	matched.sort((a, b) => a.distance - b.distance);
	return matched.map((entry) => entry.id);
}

function decideFromCandidates<T>(
	row: BankRow & { pick?: T | 'new' | undefined },
	candidates: T[],
	taken: Set<T>,
	alike: T | undefined
): MatchDecision<T> {
	if (alike !== undefined) {
		return row.pick === 'new' ? { kind: 'new', alike } : { kind: 'skip', alike };
	}
	if (row.pick === 'new') {
		return candidates.length > 0
			? { kind: 'new', candidates: listed(candidates) }
			: { kind: 'new' };
	}
	const [only] = candidates;
	if (only !== undefined && candidates.length === 1) {
		taken.add(only);
		return { kind: 'match', transactionId: only };
	}
	if (candidates.length > 1) {
		const picked = candidates.find((id) => id === row.pick);
		if (picked === undefined) return { kind: 'ask', candidates: listed(candidates) };
		taken.add(picked);
		return { kind: 'match', transactionId: picked, candidates: listed(candidates, picked) };
	}
	return { kind: 'new' };
}

export function matchBankRows<T>(
	source: BankSource,
	rows: readonly (BankRow & { pick?: T | 'new' | undefined })[],
	context: MatchContext<T>
): MatchDecision<T>[] {
	const seenIds = new Set(context.knownImportIds);
	const taken = new Set<T>();
	const fromFile = source !== 'plaid';
	const rowAmounts = new Set<number>();
	const noIdAmounts = new Set<number>();
	for (const row of rows) {
		rowAmounts.add(row.amount);
		if (row.sourceId === undefined) noIdAmounts.add(row.amount);
	}
	const repeats = buildRepeatIndex(context.knownRowsWithoutId ?? [], noIdAmounts);
	const poolByAmount = new Map<number, PoolEntry<T>[]>();
	const alikesByKey = new Map<string, Bucket<T>>();
	const alikeTaken = new Set<T>();
	const dateCache = new Map<string, number>();

	for (const candidate of context.candidates) {
		if (!rowAmounts.has(candidate.amount)) continue;
		const linkedHere = candidate.linkedFromFeed ?? candidate.linkedSources.includes(source);
		if (linkedHere) {
			if (fromFile && noIdAmounts.has(candidate.amount))
				pushBucket(alikesByKey, alikeKey(candidate.amount, candidate.date), candidate.id);
			continue;
		}
		const takesImported =
			context.matchImported === true
				? candidate.linkedSources.length > 0
				: fromFile && candidate.linkedSources.includes('plaid');
		if (candidate.cleared && !takesImported) continue;
		let bucket = poolByAmount.get(candidate.amount);
		if (bucket === undefined) {
			bucket = [];
			poolByAmount.set(candidate.amount, bucket);
		}
		bucket.push({ id: candidate.id, date: candidate.date });
	}

	return rows.map((row) => {
		if (row.sourceId !== undefined) {
			if (seenIds.has(row.sourceId)) return { kind: 'skip' };
			seenIds.add(row.sourceId);
		} else if (takeRepeatFrom(repeats, alikeTaken, row)) {
			return { kind: 'skip' };
		}
		const at = parseIsoTime(row.date, dateCache);
		const candidates = matchPoolCandidates(poolByAmount.get(row.amount), taken, at, dateCache);
		const alike =
			candidates.length === 0 && row.sourceId === undefined
				? takeAlikeFrom(alikesByKey, alikeTaken, repeats, row)
				: undefined;
		return decideFromCandidates(row, candidates, taken, alike);
	});
}

function listed<T>(candidates: T[], picked?: T): T[] {
	const nearest = candidates.slice(0, LISTED_CANDIDATES);
	if (picked === undefined || nearest.includes(picked)) return nearest;
	return [...nearest.slice(0, -1), picked];
}
