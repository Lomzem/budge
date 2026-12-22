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
	if (bank.date !== row.date) changes.push(`Bank date: ${formatDate(bank.date)}`);
	const delta = bank.amount - row.amount;
	if (delta !== 0) {
		changes.push(
			`Bank amount: ${formatCents(bank.amount)} (${delta > 0 ? '+' : ''}${formatCents(delta)})`
		);
	}
	return changes.length === 0 ? 'Bank status: Changed' : changes.join(', ');
}
