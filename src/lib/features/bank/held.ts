import type { HeldAccount } from './bankConnections.svelte';

export function labelOf(account: Pick<HeldAccount, 'name' | 'mask'>) {
	const name = account.name ?? 'Unnamed bank Account';
	return account.mask === null ? name : `${name} ending ${account.mask}`;
}

export function waitingRows(account: Pick<HeldAccount, 'rows' | 'moreRows'>) {
	return `${account.rows.toLocaleString()}${account.moreRows ? '+' : ''}`;
}
