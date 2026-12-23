export interface Choice {
	readonly value: string;
	readonly label: string;
	readonly disabled?: boolean | undefined;
	readonly cents?: number | undefined;
}
export interface ChoiceGroup {
	readonly group: string;
	readonly choices: readonly Choice[];
}
export type Choices = readonly (Choice | ChoiceGroup)[];

export function matchingChoices(choices: Choices, search: string): Choices {
	const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
	if (terms.length === 0) return choices;
	const found = (text: string) => terms.every((term) => text.toLowerCase().includes(term));
	const named = (choice: Choice) => found(choice.label);
	const hasNamed = (entry: Choice | ChoiceGroup) =>
		'group' in entry ? entry.choices.some(named) : named(entry);
	const kept = choices.flatMap((entry): (Choice | ChoiceGroup)[] => {
		if (!('group' in entry)) return !entry.disabled && named(entry) ? [entry] : [];
		const inGroup = entry.choices.filter(
			(choice) => !choice.disabled && found(`${choice.label} ${entry.group}`)
		);
		return inGroup.length === 0
			? []
			: [{ group: entry.group, choices: namedFirst(inGroup, named) }];
	});
	return namedFirst(kept, hasNamed);
}

function namedFirst<T>(entries: readonly T[], named: (entry: T) => boolean): T[] {
	return [...entries.filter(named), ...entries.filter((entry) => !named(entry))];
}

export function separated(choices: Choices, index: number): boolean {
	const [before, entry] = [choices[index - 1], choices[index]];
	return before !== undefined && entry !== undefined && ('group' in before || 'group' in entry);
}
