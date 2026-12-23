import assert from 'node:assert/strict';

import { describe, expect, test } from 'vitest';

import {
	advance,
	back,
	refuse,
	settle,
	skip,
	start,
	type Card,
	type TriageQueue
} from './triageQueue';

const cards: readonly Card[] = [
	{ id: 'coffee-1', payeeId: 'coffee' },
	{ id: 'rent', payeeId: 'landlord' },
	{ id: 'coffee-2', payeeId: 'coffee' },
	{ id: 'unnamed-1', payeeId: null },
	{ id: 'unnamed-2', payeeId: null },
	{ id: 'coffee-3', payeeId: 'coffee' }
];
const except = (...ids: string[]) => cards.filter((card) => !ids.includes(card.id));
const shown = (queue: TriageQueue) => queue.current?.id;

function pickThrough(queue: TriageQueue, open: readonly Card[]) {
	const order: (string | undefined)[] = [];
	let left = open;
	let at = queue;
	while (at.current !== undefined) {
		const { id } = at.current;
		order.push(id);
		const payeeId = left.find((card) => card.id === id)?.payeeId ?? null;
		left = left.filter((card) => card.id !== id);
		at = advance(at, left, payeeId);
	}
	return order;
}

describe('start and advance', () => {
	test('shows the first open card, or none when nothing is open', () => {
		expect(start(cards).current).toEqual({ id: 'coffee-1', revisiting: false });
		expect(start([]).current).toBeUndefined();
	});

	test('takes each Payee back to back, then the first card left, and ends once all are picked', () => {
		expect(pickThrough(start(cards), cards)).toEqual([
			'coffee-1',
			'coffee-2',
			'coffee-3',
			'rent',
			'unnamed-1',
			'unnamed-2'
		]);
	});

	test('cards without a Payee do not count as the same Payee', () => {
		const queue = start(except('coffee-1', 'rent', 'coffee-2'));
		expect(shown(queue)).toBe('unnamed-1');
		const open: readonly Card[] = [
			{ id: 'rent', payeeId: 'landlord' },
			{ id: 'unnamed-2', payeeId: null }
		];
		expect(shown(advance(queue, open, null))).toBe('rent');
	});

	test('moves on even while the picked card is still listed as open', () => {
		expect(shown(advance(start(cards), cards, 'coffee'))).toBe('coffee-2');
	});
});

describe('CardMovesByHand', () => {
	test('a refusal, a new card, and a change to other cards leave the current card', () => {
		const queue = start(cards);
		expect(refuse(queue, 'rent', 'Rent refused').current).toBe(queue.current);
		const arrived = [{ id: 'new', payeeId: 'coffee' }, ...cards];
		expect(settle(queue, arrived)).toBe(queue);
		expect(settle(queue, except('rent', 'coffee-2'))).toBe(queue);
	});

	test('the current card moves on when it is categorized elsewhere, without joining the trail', () => {
		const queue = settle(start(cards), except('coffee-1'));
		expect(queue.current).toEqual({ id: 'rent', revisiting: false });
		expect(queue.trail).toEqual([]);
		expect(settle(queue, []).current).toBeUndefined();
	});

	test('an empty queue starts when cards arrive', () => {
		const empty = start([]);
		expect(settle(empty, [])).toBe(empty);
		expect(shown(settle(empty, cards))).toBe('coffee-1');
	});

	test('a revisited card stays although it is no longer open', () => {
		const picked = advance(start(cards), except('coffee-1'), 'coffee');
		const revisited = back(picked);
		expect(settle(revisited, except('coffee-1'))).toBe(revisited);
	});
});

describe('RefusalReturns', () => {
	test('a refused card comes next with its reason, before the same Payee, and picking it again clears the reason', () => {
		const picked = advance(start(cards), except('coffee-1'), 'coffee');
		const onRent = advance(picked, except('coffee-1', 'coffee-2'), 'none');
		const refused = refuse(onRent, 'coffee-1', 'Category: Not found');
		expect(shown(refused)).toBe('rent');
		const retry = advance(refused, except('coffee-2', 'rent'), 'coffee');
		expect(retry.current).toEqual({ id: 'coffee-1', revisiting: false });
		expect(retry.refused.get('coffee-1')).toBe('Category: Not found');
		const again = advance(retry, except('coffee-1', 'coffee-2', 'rent'), 'coffee');
		expect(shown(again)).toBe('coffee-3');
		expect(again.refused.size).toBe(0);
	});

	test('a refusal after the last pick brings the card back', () => {
		const [last] = cards;
		assert(last);
		const finished = advance(start([last]), [], last.payeeId);
		expect(finished.current).toBeUndefined();
		const refused = refuse(finished, last.id, 'Offline');
		expect(refused.current).toBeUndefined();
		const returned = settle(refused, [last]);
		expect(shown(returned)).toBe(last.id);
		expect(returned.refused.get(last.id)).toBe('Offline');
	});

	test('a refused card that was then skipped by hand is not offered again', () => {
		const refused = refuse(start(cards), 'rent', 'Refused');
		const onRent = advance(refused, except('coffee-1'), 'coffee');
		expect(shown(onRent)).toBe('rent');
		const left = skip(onRent, except('coffee-1'));
		expect(shown(left)).toBe('coffee-2');
		expect(left.refused.size).toBe(0);
	});
});

describe('skip', () => {
	test('leaves the card open but passes over it, and ends when only skipped cards are left', () => {
		const two = cards.slice(0, 2);
		const skipped = skip(start(two), two);
		expect(shown(skipped)).toBe('rent');
		expect(skipped.skipped).toEqual(new Set(['coffee-1']));
		expect(skip(skipped, two).current).toBeUndefined();
		expect(shown(advance(skipped, two.slice(0, 1), 'landlord'))).toBeUndefined();
	});

	test('does nothing without a card', () => {
		const empty = start([]);
		expect(skip(empty, cards)).toBe(empty);
	});
});

describe('back', () => {
	test('retraces picked and skipped cards one by one, then does nothing', () => {
		const picked = advance(start(cards), except('coffee-1'), 'coffee');
		const skipped = skip(picked, except('coffee-1'));
		expect(shown(skipped)).toBe('rent');
		const toSkipped = back(skipped);
		expect(toSkipped.current).toEqual({ id: 'coffee-2', revisiting: true });
		const toPicked = back(toSkipped);
		expect(toPicked.current).toEqual({ id: 'coffee-1', revisiting: true });
		expect(back(toPicked)).toBe(toPicked);
	});

	test('picking or skipping a revisited card moves on to an open card and can be retraced again', () => {
		const open = except('coffee-1');
		const revisited = back(advance(start(cards), open, 'coffee'));
		const repicked = advance(revisited, open, 'coffee');
		expect(repicked.current).toEqual({ id: 'coffee-2', revisiting: false });
		expect(shown(back(repicked))).toBe('coffee-1');
		const forward = skip(revisited, open);
		expect(shown(forward)).toBe('rent');
		expect(forward.skipped.size).toBe(0);
	});

	test('a card picked twice is retraced once', () => {
		const open = except('coffee-1');
		const refused = refuse(advance(start(cards), open, 'coffee'), 'coffee-1', 'Refused');
		const returned = advance(refused, except('coffee-2'), 'coffee');
		expect(shown(returned)).toBe('coffee-1');
		const again = advance(returned, except('coffee-1', 'coffee-2'), 'coffee');
		expect(again.trail).toEqual(['coffee-2', 'coffee-1']);
	});
});
