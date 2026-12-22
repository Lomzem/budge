export const title = 'What happens to an Assigned edit typed while money moves';

const keyOf = (month, row) => JSON.stringify({ 1: month, 2: row });
const months = ['October', 'November'];
const rows = ['A', 'B'];
const keys = months.flatMap((month) => rows.map((row) => keyOf(month, row)));

const some = (byKey, test) => keys.some((key) => test(byKey[key], key));
const present = (value) => value !== 'None';
const itemsOf = (sequence) => Object.values(sequence);

function activity(v) {
	if (v.facts.wrongBase) return 'An edit was worked out from an outdated amount';
	if (v.destroyed) return 'Page closed';
	if (some(v.queued, present)) {
		if (itemsOf(v.timers).length > 0) return 'Edit queued, reading the month again soon';
		if (some(v.reads, present)) return "Edit queued, reading its month's saved amount";
		return 'Edit queued behind a change in flight';
	}
	if (some(v.edits, (edit) => edit.status === 'saving')) return 'Typed amount saving';
	if (some(v.edits, (edit) => edit.status === 'refused')) return 'Typed amount shown as Not saved';
	if (itemsOf(v.calls).length + itemsOf(v.ready).length > 0) return 'Money change in flight';
	return 'Nothing in flight';
}

export const state = activity;

export function group(v) {
	const now = activity(v);
	if (now.startsWith('Edit queued')) return 'Queued';
	return ['Typed amount saving', 'Money change in flight'].includes(now) ? 'Working' : 'At rest';
}

export const colors = { Queued: 'orange', Working: 'blue', 'At rest': 'teal' };

function typed(from, to) {
	const queued = keys.map((key) => to.queued[key]).find(present);
	if (queued === undefined) return 'you type an amount';
	const before = keys.map((key) => from.queued[key]).find(present);
	const relative = queued.kind === 'delta' && queued !== before;
	return relative ? 'you type a relative edit such as +2' : 'you type an amount to queue';
}

const nextCall = (v) => itemsOf(v.calls).find((call) => call.status === 'sent');

const CALL_NAMES = {
	save: 'the typed amount',
	move: 'the move',
	plan: 'the plan',
	undo: 'the undo',
	redo: 'the redo'
};
const nameOf = (call) => CALL_NAMES[call?.kind] ?? 'the change';

const continuation = (from) => {
	const done = itemsOf(from.ready)[0];
	if (done?.what === 'read') {
		const read = from.reads[JSON.stringify(done.key)];
		return read.failed ? "reading the month's amount fails" : "the month's amount arrives";
	}
	if (done?.what === 'arrive') return 'the shown month updates';
	const outcome = done?.call.status === 'committed' ? 'was saved' : 'was refused';
	return `the page learns ${nameOf(done?.call)} ${outcome}`;
};

const EVENTS = {
	RestoreAssignment: () => 'you press Escape',
	RetryRefusedAssignment: () => 'you press Retry',
	MoveMoney: () => 'you move money from A to B',
	ApplyPlan: () => 'you apply an Auto-Assign plan',
	StepHistory: () => 'you undo or redo',
	Undo: () => 'you undo',
	Redo: () => 'you redo',
	ChangeMonth: (from, to) => `you switch to ${to.month}`,
	DestroyController: () => 'you leave the page',
	CommitMutation: (from) => `the server saves ${nameOf(nextCall(from))}`,
	RefuseMutation: (from) => `the server refuses ${nameOf(nextCall(from))}`,
	ReceiveTransition: (from, to) => {
		const answered = itemsOf(from.asked).length - itemsOf(to.asked).length;
		return answered > 0
			? 'fresh amounts reach the page for a month it just opened'
			: 'an update reaches the page without the month it just opened';
	},
	FailOffMonthRead: () => 'reading the other month fails',
	FireReadRetry: () => 'the page reads the month again',
	OutsideWrite: () => 'another client changes the row'
};

export function step(action, from, to) {
	if (action === 'Done') return null;
	if (action === 'EnterAssignment' || action === 'TypeAssignment') return typed(from, to);
	return EVENTS[action]?.(from, to) ?? continuation(from);
}
