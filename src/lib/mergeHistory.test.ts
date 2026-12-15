import { render } from 'svelte/server';
import { expect, test } from 'vitest';

import MergeHistory from './components/categories/merge-history.svelte';

test('the merge preview marks only counts over 250 and confirms all history moves', () => {
	const { body } = render(MergeHistory, {
		props: {
			preview: {
				transactions: { moreThan: 250 },
				splitLines: 250,
				assignedMonths: 3,
				removesTarget: true
			}
		}
	});
	const text = body
		.replaceAll(/<[^>]*>/g, ' ')
		.replaceAll(/\s+/g, ' ')
		.trim();
	expect(body).toContain('aria-label="All history to merge"');
	expect(text).toBe('Transactions 250+ Split lines 250 Months with assignments 3');
});
