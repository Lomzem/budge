import { samePayee, type CreateFingerprint } from './rowOperations';

export interface CreatedFilters {
	readonly accountId?: string | undefined;
	readonly search?: string;
	readonly approval?: string;
	readonly bankChanges?: boolean;
	readonly uncategorized?: boolean;
	readonly categoryId?: string;
	readonly payee?: { readonly name: string | undefined } | undefined;
	readonly from?: string;
	readonly to?: string;
}

function matchesPayee({ payee }: CreatedFilters, { payeeName }: CreateFingerprint) {
	return payee === undefined || (payee.name !== undefined && samePayee(payee.name, payeeName));
}

function matchesCategory(filters: CreatedFilters, { categoryId }: CreateFingerprint) {
	if (filters.uncategorized) return categoryId === null;
	return filters.categoryId === undefined || filters.categoryId === categoryId;
}

export function admitsCreated(filters: CreatedFilters, created: CreateFingerprint): boolean {
	const needsTheServer = filters.search !== undefined || filters.bankChanges === true;
	return (
		!needsTheServer &&
		filters.approval !== 'unapproved' &&
		(filters.accountId === undefined || filters.accountId === created.accountId) &&
		matchesPayee(filters, created) &&
		matchesCategory(filters, created) &&
		(filters.from === undefined || filters.from <= created.date) &&
		(filters.to === undefined || created.date <= filters.to)
	);
}

interface Outgoing {
	readonly fingerprint: Pick<CreateFingerprint, 'date'>;
}

export type Placed<Row, Entry> =
	| { readonly kind: 'saved'; readonly row: Row }
	| { readonly kind: 'outgoing'; readonly entry: Entry };

export function placeOutgoing<Row extends { readonly date: string }, Entry extends Outgoing>(
	rows: readonly Row[],
	outgoing: readonly Entry[],
	complete: boolean
): readonly Placed<Row, Entry>[] {
	const dateOf = (item: Placed<Row, Entry>) =>
		item.kind === 'saved' ? item.row.date : item.entry.fingerprint.date;
	const placed: Placed<Row, Entry>[] = rows.map((row) => ({ kind: 'saved', row }));
	for (const entry of outgoing) {
		const before = placed.findIndex((item) => dateOf(item) <= entry.fingerprint.date);
		if (before === -1 && !complete) continue;
		placed.splice(before === -1 ? placed.length : before, 0, { kind: 'outgoing', entry });
	}
	return placed;
}
