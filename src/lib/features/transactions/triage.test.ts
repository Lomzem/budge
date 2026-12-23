import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Row } from './registerRows.svelte';
import type { TriageHost } from './triage.svelte';

vi.mock('./paginatedQuery.svelte', () => ({
	usePaginatedQuery: () => ({ results: [], status: 'Exhausted', error: undefined })
}));

const { Triage } = await import('./triage.svelte');

const LONGER_THAN_A_MIS_TAP_MS = 260;

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

const row = (_id: string) =>
	({ _id, payeeId: _id, payeeName: _id, categoryId: null, splits: null, transfer: null }) as Row;

function openSheet() {
	const locked = new Set<string>();
	const saved: string[] = [];
	const rows = [row('bakery'), row('cinema')];
	const triage = new Triage({
		loaded: () => rows,
		projected: (shown: Row) => shown,
		movesAccounts: () => false,
		editing: () => false,
		isPickerLocked: ({ _id }: Row) => locked.has(_id),
		choicesFor: () => [],
		rememberingFor: () => undefined,
		categoryChange: ({ option }: { option: string }) => ({
			change: { kind: 'categorize', option, phase: 'category' }
		}),
		saveCategory: ({ _id }: Row, { change }: { change: { option: string } }) => {
			saved.push(`${_id} → ${change.option}`);
			return Promise.resolve({ kind: 'saved' });
		},
		onopen: vi.fn(),
		onfinish: vi.fn()
	} as unknown as TriageHost);
	triage.open(null);
	const pick = (option: string) => {
		vi.advanceTimersByTime(LONGER_THAN_A_MIS_TAP_MS);
		triage.pick(option);
	};
	return { triage, locked, saved, pick };
}

test('a pick on a row that is still being saved as a Transfer waits for the answer', () => {
	const { triage, locked, saved, pick } = openSheet();
	locked.add('bakery');
	pick('groceries');
	expect(saved).toEqual([]);
	expect(triage.locked).toBe(true);
	expect(triage.card?.payee).toBe('bakery');

	locked.clear();
	expect(triage.locked).toBe(false);
	pick('groceries');
	expect(saved).toEqual(['bakery → groceries']);
	expect(triage.card?.payee).toBe('cinema');
});
