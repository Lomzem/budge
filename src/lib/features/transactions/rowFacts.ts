import { formatDate, localToday } from '$lib/shared/domain/date';

import type { Row } from './registerRows.svelte';

const currentYear = localToday().slice(0, 4);

export function registerDate(date: string) {
	return formatDate(date, date.slice(0, 4) === currentYear ? 'day' : 'long');
}

export function categoryOf(row: Row) {
	if (row.transfer) return `${row.amount < 0 ? 'To' : 'From'} ${row.transfer.accountName}`;
	if (row.splits) return 'Split';
	return row.categoryName ?? 'Uncategorized';
}

export function lacksCategory(row: Row) {
	return row.categoryName === null && !row.transfer && !row.splits;
}
