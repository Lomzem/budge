import { expect, test } from 'vitest';
import { bankChangeLabel } from './bankChanges';

const saved = { date: '2025-12-31', amount: -4000 };

test.each([
	{ date: '2026-01-01', amount: -4000, label: 'Bank date: Jan 1, 2026' },
	{ date: '2025-12-31', amount: -4475, label: 'Bank amount: −$44.75 (−$4.75)' },
	{
		date: '2026-01-01',
		amount: -3500,
		label: 'Bank date: Jan 1, 2026, Bank amount: −$35.00 (+$5.00)'
	}
])(
	'the register reports only changed bank fields for $date at $amount cents',
	({ date, amount, label }) => {
		expect(bankChangeLabel(saved, { date, amount })).toBe(label);
	}
);
