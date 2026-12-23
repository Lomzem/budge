export const UNCATEGORIZED_OPTION = '';

export type OperationId = number;

export type Field = 'approved' | 'category' | 'cleared' | 'details';

export type OperationTarget<Id extends string = string> =
	| { readonly kind: 'rows'; readonly ids: ReadonlySet<Id> }
	| { readonly kind: 'selection'; readonly ids: ReadonlySet<Id> }
	| { readonly kind: 'scope'; readonly accountId: string | undefined };

export interface RowPatch {
	readonly accountId?: string;
	readonly accountName?: string;
	readonly date?: string;
	readonly amount?: number;
	readonly payeeName?: string | null;
	readonly memo?: string | null;
	readonly categoryId?: string | null;
	readonly categoryName?: string | null;
	readonly approved?: boolean;
}

export interface CategorizeChange {
	readonly kind: 'categorize';
	readonly option: string;
	readonly categoryLabel: string;
	readonly approves: boolean;
	readonly phase: 'category' | 'lookup' | 'transfer';
}

export type OperationChange =
	| { readonly kind: 'approve' }
	| CategorizeChange
	| { readonly kind: 'cleared'; readonly checked: boolean }
	| { readonly kind: 'edit'; readonly patch: RowPatch };

export type SettleOutcome = 'confirmed' | 'refused' | 'abandoned';

export interface Operation<Id extends string = string> {
	readonly id: OperationId;
	readonly target: OperationTarget<Id>;
	readonly change: OperationChange;
	readonly confirmed: boolean;
}

export interface Operations<Id extends string = string> {
	readonly nextId: OperationId;
	readonly entries: readonly Operation<Id>[];
}

export interface MinimalRow<Id extends string = string> {
	readonly id: Id;
	readonly accountId: string;
	readonly approved: boolean;
}

export type Projected<R extends MinimalRow> = R;

export function emptyOperations<Id extends string = string>(): Operations<Id> {
	return { nextId: 1, entries: [] };
}

function isBulk(target: OperationTarget) {
	return target.kind !== 'rows' || target.ids.size > 1;
}

function names<Id extends string>(target: OperationTarget<Id>, id: Id) {
	return target.kind !== 'scope' && target.ids.has(id);
}

function covers(target: OperationTarget, row: MinimalRow) {
	if (target.kind !== 'scope') return target.ids.has(row.id);
	return !row.approved && (target.accountId === undefined || target.accountId === row.accountId);
}

function fieldsOf(change: OperationChange): readonly Field[] {
	switch (change.kind) {
		case 'approve':
			return ['approved'];
		case 'categorize':
			return ['category'];
		case 'cleared':
			return ['cleared'];
		case 'edit':
			return [
				'details',
				...(change.patch.categoryId === undefined ? [] : (['category'] as const)),
				...(change.patch.approved === undefined ? [] : (['approved'] as const))
			];
	}
}

function overlaps<Id extends string>(
	one: Pick<Operation<Id>, 'target' | 'change'>,
	other: Pick<Operation<Id>, 'target' | 'change'>
) {
	if (one.target.kind === 'scope' || other.target.kind === 'scope') return false;
	const { ids } = other.target;
	const fields = fieldsOf(other.change);
	return (
		[...one.target.ids].some((id) => ids.has(id)) &&
		fieldsOf(one.change).some((field) => fields.includes(field))
	);
}

function awaitsLookup({ change, confirmed }: Operation) {
	return !confirmed && change.kind === 'categorize' && change.phase === 'lookup';
}

function withoutOutlived<Id extends string>(entries: readonly Operation<Id>[]) {
	return entries.filter(
		(entry) =>
			!entry.confirmed ||
			entries.some((older) => !older.confirmed && older.id < entry.id && overlaps(older, entry))
	);
}

export function begin<Id extends string>(
	s: Operations<Id>,
	target: OperationTarget<Id>,
	change: OperationChange
): readonly [Operations<Id>, OperationId] {
	const started: Operation<Id> = { id: s.nextId, target, change, confirmed: false };
	const kept = s.entries.filter((entry) => !(awaitsLookup(entry) && overlaps(entry, started)));
	return [{ nextId: s.nextId + 1, entries: [...withoutOutlived(kept), started] }, started.id];
}

export function updatePhase<Id extends string>(
	s: Operations<Id>,
	id: OperationId,
	phase: 'lookup' | 'transfer'
): Operations<Id> {
	return {
		...s,
		entries: s.entries.map((entry) =>
			entry.id === id && entry.change.kind === 'categorize'
				? { ...entry, change: { ...entry.change, phase } }
				: entry
		)
	};
}

export function settle<Id extends string>(
	s: Operations<Id>,
	id: OperationId,
	outcome: SettleOutcome
): Operations<Id> {
	const entries =
		outcome === 'confirmed'
			? s.entries.map((entry) => (entry.id === id ? { ...entry, confirmed: true } : entry))
			: s.entries.filter((entry) => entry.id !== id);
	return { ...s, entries: withoutOutlived(entries) };
}

export function applied<R extends MinimalRow>(row: R, change: OperationChange): R {
	switch (change.kind) {
		case 'approve':
			return { ...row, approved: true };
		case 'cleared':
			return { ...row, cleared: change.checked };
		case 'edit':
			return { ...row, ...change.patch };
		case 'categorize': {
			if (change.phase !== 'category') return row;
			const uncategorized = change.option === UNCATEGORIZED_OPTION;
			return {
				...row,
				categoryId: uncategorized ? null : change.option,
				categoryName: uncategorized ? null : change.categoryLabel,
				approved: row.approved || change.approves
			};
		}
	}
}

export function project<R extends MinimalRow>(s: Operations<R['id']>, row: R): Projected<R> {
	return s.entries
		.filter(({ target, confirmed }) => names(target, row.id) && (confirmed || !isBulk(target)))
		.reduce((shown, { change }) => applied(shown, change), row);
}

export function latest<Id extends string>(
	s: Operations<Id>,
	id: Id,
	field: Field
): Operation<Id> | undefined {
	return s.entries.findLast(
		({ target, change }) => names(target, id) && !isBulk(target) && fieldsOf(change).includes(field)
	);
}

export function locks<R extends MinimalRow>(s: Operations<R['id']>, row: R): boolean {
	return s.entries.some(
		({ target, change, confirmed }) =>
			!confirmed &&
			covers(target, row) &&
			(isBulk(target) || (change.kind === 'categorize' && change.phase !== 'category'))
	);
}

export function hasPending<Id extends string>(s: Operations<Id>, id: Id): boolean {
	return s.entries.some(
		({ target, confirmed }) => !confirmed && (target.kind === 'scope' || target.ids.has(id))
	);
}

export function pendingRows<Id extends string>(s: Operations<Id>): ReadonlySet<Id> {
	return new Set(
		s.entries.flatMap(({ target, confirmed }) =>
			confirmed || target.kind === 'scope' || isBulk(target) ? [] : [...target.ids]
		)
	);
}

export function bulkPending(s: Operations, kind: OperationChange['kind']): boolean {
	return s.entries.some(
		({ target, change, confirmed }) => !confirmed && isBulk(target) && change.kind === kind
	);
}

export interface CreateFingerprint {
	readonly accountId: string;
	readonly date: string;
	readonly amountCents: number;
	readonly payeeName: string | null;
	readonly categoryId: string | null;
}

export interface OutgoingEntry<Id extends string = string, Draft = unknown> {
	readonly tempId: string;
	readonly fingerprint: CreateFingerprint;
	readonly knownServerIds: ReadonlySet<Id>;
	readonly serverId: Id | undefined;
	readonly status: 'saving' | 'refused';
	readonly draft: Draft;
	readonly errorReason?: string | undefined;
}

export interface CreatedRow<Id extends string = string> extends MinimalRow<Id> {
	readonly date: string;
	readonly amount: number;
	readonly payeeName: string | null;
	readonly categoryId: string | null;
}

export function samePayee(one: string | null, other: string | null) {
	return (one ?? '').trim().toLowerCase() === (other ?? '').trim().toLowerCase();
}

function mayBe<Id extends string>(entry: OutgoingEntry<Id>, row: CreatedRow<Id>) {
	const { fingerprint, knownServerIds } = entry;
	return (
		!knownServerIds.has(row.id) &&
		fingerprint.accountId === row.accountId &&
		fingerprint.date === row.date &&
		fingerprint.amountCents === row.amount &&
		fingerprint.categoryId === row.categoryId &&
		samePayee(fingerprint.payeeName, row.payeeName)
	);
}

export function reconcileOutgoing<R extends CreatedRow, Draft>(
	outgoing: readonly OutgoingEntry<R['id'], Draft>[],
	serverRows: readonly R[]
): readonly OutgoingEntry<R['id'], Draft>[] {
	const claimedBy = new Map<string, OutgoingEntry<R['id'], Draft>>();
	const claim = (entry: OutgoingEntry<R['id'], Draft>, tried: Set<string>): boolean =>
		serverRows.some((row) => {
			if (tried.has(row.id) || !mayBe(entry, row)) return false;
			tried.add(row.id);
			const holder = claimedBy.get(row.id);
			if (holder !== undefined && !claim(holder, tried)) return false;
			claimedBy.set(row.id, entry);
			return true;
		});
	return outgoing.filter(
		(entry) =>
			entry.status === 'refused' || entry.serverId !== undefined || !claim(entry, new Set())
	);
}

export function resolveOutgoing<Id extends string, Draft>(
	outgoing: readonly OutgoingEntry<Id, Draft>[],
	tempId: string,
	serverId: Id
): readonly OutgoingEntry<Id, Draft>[] {
	return outgoing
		.filter((entry) => entry.tempId !== tempId)
		.map((entry) => ({
			...entry,
			knownServerIds: new Set([...entry.knownServerIds, serverId])
		}));
}

export interface LaneInput {
	readonly split: boolean;
	readonly transfer: boolean;
	readonly unlocksReconciled: boolean;
	readonly expectsUnchanged: boolean;
	readonly addAnother: boolean;
	readonly date: string;
	readonly cutoverDate: string | undefined;
}

export function laneOf(input: LaneInput): 'instant' | 'guarded' {
	const guarded =
		input.split ||
		input.transfer ||
		input.unlocksReconciled ||
		input.expectsUnchanged ||
		input.addAnother ||
		input.cutoverDate === undefined ||
		input.date < input.cutoverDate;
	return guarded ? 'guarded' : 'instant';
}
