import { describe, expect, test } from 'vitest';

import { matchingChoices, type Choices } from './choices';

const choices: Choices = [
	{ value: 'none', label: 'Uncategorized' },
	{
		group: 'Home',
		choices: [
			{ value: 'rent', label: 'Rent', cents: 120_000 },
			{ value: 'closed', label: 'Home Office', disabled: true }
		]
	},
	{
		group: 'Bills',
		choices: [
			{ value: 'phone', label: 'Phone' },
			{ value: 'insurance', label: 'Home Insurance' }
		]
	}
];

function found(search: string) {
	return matchingChoices(choices, search).flatMap((entry) =>
		'group' in entry ? entry.choices.map((choice) => choice.value) : [entry.value]
	);
}

describe('searching choices', () => {
	test('finds a choice by words from its name and its group, in any order and case', () => {
		expect(found('pho BILLS')).toEqual(['phone']);
		expect(found('uncat')).toEqual(['none']);
	});

	test('a group’s name finds every choice in it that can be picked', () => {
		expect(found('bills')).toEqual(['phone', 'insurance']);
	});

	test('a choice named like the search comes before one that only its group matches', () => {
		expect(found('home')).toEqual(['insurance', 'rent']);
	});

	test('a blank search keeps every choice, and one that nothing matches keeps none', () => {
		expect(matchingChoices(choices, ' ')).toEqual(choices);
		expect(found('rent bills')).toEqual([]);
	});

	test('a found choice keeps its balance', () => {
		expect(matchingChoices(choices, 'rent')).toEqual([
			{ group: 'Home', choices: [{ value: 'rent', label: 'Rent', cents: 120_000 }] }
		]);
	});
});
