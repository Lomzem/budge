import { describe, expect, test } from 'vitest';

import { arrange, emptyHeldOrder, hold, release, resnapshot, type HeldOrder } from './heldOrder';

interface TestRow {
	readonly _id: string;
	readonly note: string;
}

const row = (_id: string, note = 'live'): TestRow => ({ _id, note });
const rows = (ids: string) => ids.split('').map((id) => row(id));
const sections = (waiting: string, done: string) => [
	{ label: 'waiting', rows: rows(waiting) },
	{ label: 'done', rows: rows(done) }
];
const ids = (arranged: ReturnType<typeof arrange<TestRow>>) =>
	arranged.map((section) => section.rows.map(({ _id }) => _id).join(''));
const holding = (
	waiting: string,
	done: string,
	id: string,
	held: HeldOrder<TestRow> = emptyHeldOrder()
) => hold(held, sections(waiting, done), row(id, 'snapshot'));

describe('arrange', () => {
	test('holds nothing until a row is held', () => {
		const natural = sections('ab', 'xy');
		expect(arrange(emptyHeldOrder<TestRow>(), natural, true)).toBe(natural);
	});

	test('keeps a row in its place, first, middle, last, or alone, after the server moves it', () => {
		expect(ids(arrange(holding('abc', 'xy', 'a'), sections('bc', 'xay'), true))).toEqual([
			'abc',
			'xy'
		]);
		expect(ids(arrange(holding('abc', 'xy', 'b'), sections('ac', 'xby'), true))).toEqual([
			'abc',
			'xy'
		]);
		expect(ids(arrange(holding('abc', 'xy', 'c'), sections('ab', 'cxy'), true))).toEqual([
			'abc',
			'xy'
		]);
		expect(ids(arrange(holding('a', 'xy', 'a'), sections('', 'xay'), true))).toEqual(['a', 'xy']);
	});

	test('keeps several held rows in place, including when their neighbors leave', () => {
		const held = holding('abcd', 'xy', 'c', holding('abcd', 'xy', 'b'));
		expect(ids(arrange(held, sections('ad', 'bcxy'), true))).toEqual(['abcd', 'xy']);
		expect(ids(arrange(held, sections('d', 'abcxy'), true))).toEqual(['bcd', 'axy']);
	});

	test('a row acted on again keeps its first place', () => {
		const once = holding('ab', 'x', 'a');
		const moved = sections('b', 'ax');
		const twice = hold(once, arrange(once, moved, true), row('a'));
		expect(ids(arrange(twice, moved, true))).toEqual(['ab', 'x']);
	});

	test('a held row keeps its place among the rows of its section when a row of the other section joins them', () => {
		const held = holding('ab', 'xyz', 'y');
		expect(ids(arrange(held, sections('a', 'xzb'), true))).toEqual(['a', 'xyzb']);
		const first = holding('ab', 'xyz', 'x');
		expect(ids(arrange(first, sections('a', 'byzx'), true))).toEqual(['a', 'bxyz']);
	});

	test('new rows arrive around a held one', () => {
		const held = holding('abc', '', 'b');
		expect(ids(arrange(held, sections('nac', 'bx'), true))).toEqual(['nabc', 'x']);
	});

	test('shows the live row while there is one, and its snapshot only when asked', () => {
		const held = holding('abc', '', 'b');
		const [live] = arrange(held, sections('ac', 'b'), true);
		expect(live?.rows[1]).toEqual(row('b', 'live'));
		const [left] = arrange(held, sections('ac', ''), true);
		expect(left?.rows[1]).toEqual(row('b', 'snapshot'));
		expect(ids(arrange(held, sections('ac', ''), false))).toEqual(['ac', '']);
	});
});

describe('resnapshot and release', () => {
	test('a snapshot follows the change that settled it, or stops showing', () => {
		const held = holding('abc', '', 'b');
		const settled = resnapshot(held, 'b', (snapshot) => ({ ...snapshot, note: 'approved' }));
		const [section] = arrange(settled, sections('ac', ''), true);
		expect(section?.rows[1]).toEqual(row('b', 'approved'));
		const gone = resnapshot(held, 'b', () => undefined);
		expect(ids(arrange(gone, sections('ac', ''), true))).toEqual(['ac', '']);
		expect(ids(arrange(gone, sections('ac', 'b'), true))).toEqual(['abc', '']);
	});

	test('a released row takes its server place while the others stay held', () => {
		const held = release(holding('abc', 'x', 'b', holding('abc', 'x', 'a')), 'a');
		expect(ids(arrange(held, sections('c', 'xab'), true))).toEqual(['bc', 'xa']);
		expect(release(held, 'a')).toBe(held);
	});
});
