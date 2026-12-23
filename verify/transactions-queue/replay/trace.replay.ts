import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { useOwnerEnv } from '../../../convex/test.helper';
import { type ModelState, readTrace, type TlaValue } from '../../budget-queue/replay/trace';
import { BANK_ROWS, type Did, PAYEES, settingOf, startSession, TODAY } from './session';

type Observed = Awaited<ReturnType<Awaited<ReturnType<typeof startSession>>['observe']>>;

useOwnerEnv();
beforeEach(() => {
	vi.useFakeTimers({ now: new Date(`${TODAY}T19:00:00Z`) });
	vi.spyOn(console, 'error').mockReturnValue(undefined);
	vi.spyOn(console, 'log').mockReturnValue(undefined);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const names = (value: readonly TlaValue[]) => value.map(String).toSorted();
const field = (value: TlaValue | undefined, name: string) =>
	value instanceof Map ? value.get(name) : undefined;

function textOf(value: TlaValue | undefined) {
	if (typeof value !== 'string') throw new Error('The model has no text here.');
	return value;
}

const REFUSED = 'Category change failed';

function problemText(kind: string, row: string) {
	const payee = PAYEES[row] ?? '';
	switch (kind) {
		case 'approve':
			return `Approve failed: ${payee}`;
		case 'late':
			return `${payee}: ${REFUSED}`;
		case 'undo':
			return 'Undo failed';
		case 'bulk':
			return row === 'categorizeMany' ? REFUSED : 'Approve failed';
		default:
			return REFUSED;
	}
}

function predictSheet(state: ModelState) {
	if (state.at('page', 'sheet') === undefined) return undefined;
	const sheet = (name: string) => state.at('page', 'sheet', name);
	const alert = textOf(sheet('alert'));
	return {
		card: textOf(sheet('card')),
		cat: textOf(sheet('cat')),
		left: Number(sheet('left')),
		lookingUp: sheet('lookingUp') === true,
		back: sheet('back') === true,
		alert: alert === '' ? '' : problemText('late', alert)
	};
}

function predictPage(state: ModelState): Observed['page'] {
	const rows = state.list('page', 'rows').map((row) => ({
		id: textOf(field(row, 'id')),
		cat: textOf(field(row, 'cat')),
		approved: field(row, 'approved') === true,
		busy: field(row, 'busy') === true
	}));
	return {
		loaded: state.at('page', 'loaded') === true,
		rows,
		outgoing: state.number('page', 'outgoing'),
		undoBlocked: state.at('page', 'undoBlocked') === true,
		selected: names(state.list('page', 'selected')),
		selecting: state.at('page', 'selecting') === true,
		sheet: predictSheet(state)
	};
}

function predict(state: ModelState): Observed {
	const here = state.at('destroyed') === false;
	const problem = state.at('problem');
	const draft = state.at('kept', 0, 'draft');
	const rows = BANK_ROWS.filter((name) => state.at('server', name) !== undefined);
	return {
		page: here ? predictPage(state) : undefined,
		problem:
			problem === undefined
				? ''
				: problemText(textOf(field(problem, 'kind')), textOf(field(problem, 'row'))),
		undo:
			here && state.at('page', 'undo') !== undefined
				? {
						kind: state.at('page', 'undo', 'kind') as 'approved' | 'categorized' | 'undone',
						ids: names(state.list('page', 'undo', 'ids'))
					}
				: undefined,
		editor: state.at('editor') !== undefined,
		kept: draft === undefined ? undefined : String(state.number('kept', 0, 'draft')),
		saved: [...rows, 'n1', 'n2'].map((name) =>
			state.at('server', name) === undefined
				? undefined
				: {
						cat: textOf(state.at('server', name, 'cat')),
						approved: state.at('server', name, 'approved') === true
					}
		),
		unanswered: state.calls().filter((call) => call.get('status') === 'sent').length,
		asked: here
			? state.list('asked').map((ask) => field(ask, 'what') as 'view' | 'more' | 'lookup')
			: undefined
	};
}

const byId = (one: { id: string }, other: { id: string }) => one.id.localeCompare(other.id);

function comparable(observed: Observed, grouped: boolean): Observed {
	const { page } = observed;
	if (!grouped || page === undefined) return observed;
	return { ...observed, page: { ...page, rows: page.rows.toSorted(byId) } };
}

const source = process.env.TRANSACTIONS_QUEUE_TRACES ?? '';
const files = statSync(source).isDirectory()
	? readdirSync(source).map((name) => join(source, name))
	: [source];

test.each(files)('%s', async (file) => {
	const states = readTrace(readFileSync(file, 'utf8'));
	expect(states.length).toBeGreaterThan(1);
	const [first] = states;
	if (first === undefined) return;
	const { run, observe, end } = await startSession(
		settingOf(first, textOf(first.at('view', 'name')))
	);
	onTestFinished(end);
	const story: string[] = [];
	for (const [index, state] of states.entries()) {
		if (states[index - 1]?.equals(state) === true) continue;
		const did: Did = {
			do: textOf(state.at('did', 'do')),
			row: textOf(state.at('did', 'row')),
			option: textOf(state.at('did', 'option')),
			count: state.number('did', 'count')
		};
		if (index > 0) {
			story.push(JSON.stringify(did));
			await run(did);
		}
		const grouped = state.at('view', 'grouped') === true;
		expect(
			comparable(await observe(state.at('destroyed') === false), grouped),
			`state ${String(index + 1)} after\n${story.join('\n')}`
		).toEqual(comparable(predict(state), grouped));
	}
});
