import { describe, expect, test } from 'vitest';

import { admitsCreated, placeOutgoing, type CreatedFilters } from './outgoingRows';

const created = {
	accountId: 'checking',
	date: '2026-07-10',
	amountCents: -1234,
	payeeName: 'Corner Shop',
	categoryId: 'groceries'
};

describe('a created Transaction the server has not confirmed', () => {
	test.each<[string, CreatedFilters]>([
		['no filters', {}],
		['its Account', { accountId: 'checking' }],
		['its Category', { categoryId: 'groceries' }],
		['its Payee in another case', { payee: { name: 'corner shop' } }],
		['a range that ends on its date', { from: '2026-07-01', to: '2026-07-10' }]
	])('shows under %s', (_, filters) => {
		expect(admitsCreated(filters, created)).toBe(true);
	});

	test.each<[string, CreatedFilters]>([
		['another Account', { accountId: 'savings' }],
		['Unapproved', { approval: 'unapproved' }],
		['bank changes', { bankChanges: true }],
		['a search', { search: 'corner' }],
		['another Category', { categoryId: 'rent' }],
		['Uncategorized', { uncategorized: true }],
		['another Payee', { payee: { name: 'Landlord' } }],
		['a Payee whose name is not loaded', { payee: { name: undefined } }],
		['later dates', { from: '2026-07-11' }],
		['earlier dates', { to: '2026-07-09' }]
	])('stays out of %s', (_, filters) => {
		expect(admitsCreated(filters, created)).toBe(false);
	});

	test('stays out of a Payee filter still loading its name, even with no Payee', () => {
		const nameless = { ...created, payeeName: null };
		expect(admitsCreated({ payee: { name: undefined } }, nameless)).toBe(false);
	});

	test('an uncategorized one shows under Uncategorized', () => {
		expect(admitsCreated({ uncategorized: true }, { ...created, categoryId: null })).toBe(true);
	});
});

describe('placing created Transactions among saved ones', () => {
	const rows = [{ date: '2026-07-12' }, { date: '2026-07-10' }, { date: '2026-07-01' }];
	const outgoing = (tempId: string, date: string) => ({ tempId, fingerprint: { date } });
	const order = (
		placed: ReturnType<typeof placeOutgoing<{ date: string }, ReturnType<typeof outgoing>>>
	) => placed.map((item) => (item.kind === 'saved' ? item.row.date : item.entry.tempId));

	test('puts the newest first on a shared date', () => {
		const placed = placeOutgoing(
			rows,
			[outgoing('first', '2026-07-10'), outgoing('second', '2026-07-10')],
			true
		);
		expect(order(placed)).toEqual(['2026-07-12', 'second', 'first', '2026-07-10', '2026-07-01']);
	});

	test('puts the oldest last only when every row is loaded', () => {
		const oldest = [outgoing('oldest', '2026-06-01')];
		expect(order(placeOutgoing(rows, oldest, true)).at(-1)).toBe('oldest');
		expect(order(placeOutgoing(rows, oldest, false))).not.toContain('oldest');
	});
});
