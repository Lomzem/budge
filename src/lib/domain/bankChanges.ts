import { formatDate } from './dates';
import { formatCents } from './money';

export const BANK_CHANGE_LIMIT = 500;

export function formatBankChangeCount({
	count,
	complete
}: {
	count: number;
	complete: boolean;
}): string {
	return `${String(count)}${complete ? '' : '+'} ${count === 1 && complete ? 'bank change' : 'bank changes'}`;
}

interface BankFields {
	date: string;
	amount: number;
}

export function bankChangeLabel(row: BankFields, bank: BankFields) {
	const changes = [];
	if (bank.date !== row.date) changes.push(`date to ${formatDate(bank.date)}`);
	const delta = bank.amount - row.amount;
	if (delta !== 0) {
		changes.push(
			`amount to ${formatCents(bank.amount)} (${delta > 0 ? '+' : ''}${formatCents(delta)})`
		);
	}
	return changes.length ? `Bank changed this ${changes.join(', ')}` : 'Bank changed this';
}
