export type RegisterScope = 'all' | 'account';

export type RowAction =
	| { readonly kind: 'review'; readonly importId: string }
	| { readonly kind: 'approve' }
	| { readonly kind: 'cleared'; readonly checked: boolean }
	| { readonly kind: 'locked' }
	| { readonly kind: 'none' };

interface ActionableRow {
	readonly approved: boolean;
	readonly cleared: boolean;
	readonly reconciled: boolean;
	readonly bankRows: readonly { readonly _id: string; readonly state: string }[];
}

export function rowAction(row: ActionableRow, scope: RegisterScope): RowAction {
	const flagged = row.bankRows.find((bankRow) => bankRow.state !== 'linked');
	if (flagged !== undefined) return { kind: 'review', importId: flagged._id };
	if (!row.approved) return { kind: 'approve' };
	if (scope === 'all') return { kind: 'none' };
	return row.reconciled ? { kind: 'locked' } : { kind: 'cleared', checked: row.cleared };
}
