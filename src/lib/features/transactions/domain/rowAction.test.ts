import { describe, expect, it } from 'vitest';

import { rowAction } from './rowAction';

const row = {
	approved: true,
	cleared: false,
	reconciled: false,
	bankRows: [{ _id: 'linked-import', state: 'linked' }]
};

describe('the one action a phone row offers', () => {
	it('reviews a bank change before anything else', () => {
		const flagged = {
			...row,
			approved: false,
			bankRows: [...row.bankRows, { _id: 'changed-import', state: 'changed' }]
		};

		expect(rowAction(flagged, 'all')).toEqual({ kind: 'review', importId: 'changed-import' });
		expect(rowAction(flagged, 'account')).toEqual({ kind: 'review', importId: 'changed-import' });
	});

	it('approves an Unapproved row in every register', () => {
		expect(rowAction({ ...row, approved: false }, 'all')).toEqual({ kind: 'approve' });
		expect(rowAction({ ...row, approved: false, reconciled: true }, 'account')).toEqual({
			kind: 'approve'
		});
	});

	it('clears only in the register of one Account', () => {
		expect(rowAction(row, 'all')).toEqual({ kind: 'none' });
		expect(rowAction(row, 'account')).toEqual({ kind: 'cleared', checked: false });
		expect(rowAction({ ...row, cleared: true }, 'account')).toEqual({
			kind: 'cleared',
			checked: true
		});
	});

	it('locks a reconciled row', () => {
		const reconciled = { ...row, cleared: true, reconciled: true };

		expect(rowAction(reconciled, 'account')).toEqual({ kind: 'locked' });
		expect(rowAction(reconciled, 'all')).toEqual({ kind: 'none' });
	});
});
