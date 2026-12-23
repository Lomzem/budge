import { formatCents } from '$lib/shared/domain/money';

import type { Fact } from '$lib/shared/facts';

import type { Row } from './registerRows.svelte';
import type { transferToReplace } from './transactionDraft';

type Replacement = NonNullable<ReturnType<typeof transferToReplace>>;

export interface TransactionChange {
	readonly accountName: string;
	readonly amount: number;
	readonly result: string;
	readonly balanceChange: number;
}

export function signedCents(amount: number) {
	return `${amount > 0 ? '+' : ''}${formatCents(amount)}`;
}

export function balanceFacts(changes: readonly TransactionChange[]): Fact[] {
	const byAccount = new Map(changes.map((change) => [change.accountName, change.balanceChange]));
	return [...byAccount]
		.filter(([, balanceChange]) => balanceChange !== 0)
		.map(([accountName, balanceChange]) => ({
			label: `${accountName} balance`,
			value: signedCents(balanceChange)
		}));
}

export function deletionChanges(
	row: Pick<Row, 'accountName' | 'amount' | 'transfer'>
): TransactionChange[] {
	const sides = [
		{ accountName: row.accountName, amount: row.amount },
		...(row.transfer ? [{ accountName: row.transfer.accountName, amount: -row.amount }] : [])
	];
	return sides.map((side) => ({ ...side, result: 'Delete', balanceChange: -side.amount }));
}

export function replacementChanges(
	kept: { readonly accountName: string; readonly amount: number; readonly balanceChange: number },
	other: Replacement,
	movesTo: string | undefined
): TransactionChange[] {
	return [
		{ ...kept, result: 'Keep' },
		{
			accountName: other.accountName,
			amount: other.expected.amount,
			result: other.action === 'moves' ? `Move → ${movesTo ?? 'Account'}` : 'Delete',
			balanceChange: other.balanceChange
		}
	];
}
