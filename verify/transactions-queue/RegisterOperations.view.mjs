export const title = 'What happens to a Transaction while its changes are being saved';

const present = (value) => value !== 'None';
const itemsOf = (sequence) => Object.values(sequence);

function sheetActivity({ card, lookingUp, alert }) {
	if (lookingUp) return 'Categorize sheet open, looking for the other side of a Transfer';
	if (alert !== '') return 'Categorize sheet open, showing a refusal';
	return card === '' ? 'Categorize sheet open, loading' : 'Categorize sheet open on a card';
}

function activity(v) {
	const { page } = v;
	if (v.destroyed) return 'Page closed';
	if (page.editor !== '') return 'Editor open';
	if (present(page.sheet)) return sheetActivity(page.sheet);
	if (!page.loaded) return 'List loading';
	if (present(page.problem)) return 'A refusal is on screen';
	if (itemsOf(page.rows).some((row) => row.busy)) return 'A row is locked while it is saved';
	if (itemsOf(v.calls).length > 0) return 'A change shown, not yet confirmed';
	if (page.selecting) return 'Selecting rows';
	return present(page.undo) ? 'Saved, with Undo on offer' : 'Nothing in flight';
}

export const state = activity;

const WORKING = [
	'List loading',
	'A row is locked while it is saved',
	'A change shown, not yet confirmed'
];

export function group(v) {
	const now = activity(v);
	if (now.startsWith('Categorize') || now === 'Editor open') return 'Over the register';
	return WORKING.includes(now) ? 'Working' : 'At rest';
}

export const colors = { 'Over the register': 'orange', Working: 'blue', 'At rest': 'teal' };

const CALL_NAMES = {
	approve: 'the approval',
	approveMany: 'the bulk approval',
	approveAll: 'the bulk approval',
	categorize: 'the Category',
	categorizeMany: 'the bulk Category',
	unapprove: 'the Undo',
	undoCategorizeMany: 'the Undo',
	update: 'the edit',
	split: 'the split',
	create: 'the new Transaction'
};
const nextCall = (v) => itemsOf(v.calls).find((call) => call.status === 'sent');
const nameOf = (v) => CALL_NAMES[nextCall(v)?.kind] ?? 'the change';

const EVENTS = {
	TapApprove: () => 'you approve a row',
	TapCategory: () => 'you pick a Category or a Transfer',
	ApproveEvery: () => 'you press Approve all',
	TapBulkCategory: () => 'you categorize the selected rows',
	PressUndo: () => 'you press Undo',
	PressSelect: () => 'you press Select',
	TapTick: () => 'you tick a row',
	PressDone: () => 'you press Done',
	ChangeFilter: () => 'you change the filter',
	GroupByPayee: () => 'you change the grouping',
	LeavePage: () => 'you leave the page',
	AddTransaction: () => 'you add a Transaction',
	TapEdit: () => 'you edit a row',
	ReviewDraft: () => 'you press Review',
	SaveEditor: () => 'you save the editor',
	CancelEditor: () => 'you cancel the editor',
	TriageStart: () => 'you open the Categorize sheet',
	TapCard: () => 'you pick on the card',
	TriageSkip: () => 'you skip the card',
	TriageBack: () => 'you go back a card',
	TriageSplit: () => 'you press Split on the card',
	TriageClose: () => 'you close the sheet',
	Commit: (from) => `the server saves ${nameOf(from)}`,
	CommitMutation: (from) => `the server saves ${nameOf(from)}`,
	HearCommit: () => 'the answer to a save arrives before the new list',
	RefuseMutation: (from) => `the server refuses ${nameOf(from)}`,
	RejectMutation: () => 'the server refuses to replace a Transfer or a split',
	ReceiveTransition: (from, to) =>
		itemsOf(to.asked).length < itemsOf(from.asked).length
			? 'an update answers a new query'
			: 'an update brings the saved rows'
};

export function step(action, from, to) {
	return EVENTS[action]?.(from, to) ?? null;
}
