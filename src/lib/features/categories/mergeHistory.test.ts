import { render } from 'svelte/server';
import { expect, test } from 'vitest';

import MergeHistory from './merge-history.svelte';

function rowsOf(destination: string | undefined) {
	const { body } = render(MergeHistory, {
		props: {
			source: 'Coffee',
			destination,
			preview: {
				transactions: { moreThan: 250 },
				splitLines: 250,
				assignedMonths: 3,
				removesTarget: true
			}
		}
	});
	return body
		.replaceAll(/<[^>]*>/g, ' ')
		.replaceAll(/\s+/g, ' ')
		.trim();
}

test('the merge preview marks only counts over 250 and names what the merge removes', () => {
	expect(rowsOf('Groceries')).toBe(
		'History Coffee → Groceries Transactions 250+ Split lines 250 Assignments 3 months Target Removed Coffee Deleted permanently'
	);
});

test('the merge preview leaves its destination open until one is picked', () => {
	expect(rowsOf(undefined)).toMatch(/^History Coffee → … Transactions/);
});
