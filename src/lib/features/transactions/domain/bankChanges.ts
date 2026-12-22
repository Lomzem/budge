import { formatDate } from '../../../shared/domain/date';
import { formatCents } from '../../../shared/domain/money';

export const BANK_CHANGE_LIMIT = 500;

export function formatBankChangeCount(
	{ count, complete }: { count: number; complete: boolean },
	format: 'short' | 'full' = 'full'
): string {
	const unit = count === 1 && complete ? 'change' : 'changes';
	return `${String(count)}${complete ? '' : '+'} ${format === 'full' ? 'bank ' : ''}${unit}`;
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
