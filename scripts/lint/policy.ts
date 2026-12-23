export const GENERATED_UI_PATHS = [
	'src/lib/components/ui/**/*',
	'!src/lib/components/ui/**/',
	'!src/lib/components/ui/button/button.svelte',
	'!src/lib/components/ui/dialog/dialog-body.svelte',
	'!src/lib/components/ui/dialog/dialog-content.svelte',
	'!src/lib/components/ui/table/table-variants.ts',
	'!src/lib/components/ui/table/table.svelte',
	'!src/lib/components/ui/table/table-row.svelte',
	'!src/lib/components/ui/table/table-head.svelte',
	'!src/lib/components/ui/table/table-cell.svelte',
	'!src/lib/components/ui/progress/progress.svelte',
	'!src/lib/components/ui/dialog/dialog-overlay.svelte',
	'!src/lib/components/ui/dialog/dialog-title.svelte',
	'!src/lib/components/ui/dialog/dialog-footer.svelte',
	'!src/lib/components/ui/alert-dialog/alert-dialog-overlay.svelte',
	'!src/lib/components/ui/alert-dialog/alert-dialog-content.svelte',
	'!src/lib/components/ui/alert-dialog/alert-dialog-title.svelte',
	'!src/lib/components/ui/alert-dialog/alert-dialog-footer.svelte',
	'!src/lib/components/ui/dropdown-menu/dropdown-menu-content.svelte',
	'!src/lib/components/ui/dropdown-menu/dropdown-menu-sub-content.svelte',
	'!src/lib/components/ui/dropdown-menu/dropdown-menu-item.svelte',
	'!src/lib/components/ui/dropdown-menu/dropdown-menu-radio-item.svelte',
	'!src/lib/components/ui/context-menu/context-menu-content.svelte',
	'!src/lib/components/ui/context-menu/context-menu-sub-content.svelte',
	'!src/lib/components/ui/context-menu/context-menu-item.svelte',
	'!src/lib/components/ui/checkbox/checkbox.svelte',
	'!src/lib/components/ui/radio-group/radio-group.svelte',
	'!src/lib/components/ui/radio-group/radio-group-item.svelte',
	'!src/lib/components/ui/radio-group/radio-group-segment.svelte',
	'!src/lib/components/ui/label/label.svelte',
	'!src/lib/components/ui/input/input.svelte',
	'!src/lib/components/ui/select/select-trigger.svelte',
	'!src/lib/components/ui/select/select-content.svelte',
	'!src/lib/components/ui/select/select-item.svelte',
	'!src/lib/components/ui/scroll-area/scroll-area.svelte',
	'!src/lib/components/ui/scroll-area/scroll-area-scrollbar.svelte',
	'!src/lib/components/ui/command/command.svelte',
	'!src/lib/components/ui/command/command-input.svelte',
	'!src/lib/components/ui/command/command-list.svelte',
	'!src/lib/components/ui/command/command-group.svelte',
	'!src/lib/components/ui/command/command-item.svelte',
	'!src/lib/components/ui/popover/popover-content.svelte',
	'!src/lib/components/ui/popover/popover-trigger.svelte'
];

export const GUARDED_RULES = new Set([
	'local/no-ui-prose',
	'local/no-subheadings',
	'local/no-redundant-title',
	'local/no-pills',
	'local/banned-copy',
	'local/concise-copy',
	'local/shell-queries',
	'local/budget-mutation-owner'
]);
export const BUDGET_MUTATION_OWNER = {
	owner: 'src/lib/features/budget/budget.svelte.ts',
	allowQueries: ['month']
};
export const POPUP_CONTENT =
	/^src\/lib\/components\/ui\/(?:context-menu|dropdown-menu|popover|select)\/[^/]+-content\.svelte$/;
export const DIRECTIVE =
	/^(?:oxlint-disable(?:-line|-next-line)?|oxlint-enable|@ts-expect-error|@effect-diagnostics|oxfmt-ignore|svelte-ignore)(?=$|\s)/;
export const BANNED_COPY = [
	{
		pattern: '\\bright now\\b',
		flags: 'i',
		why: 'is filler.',
		instead: 'When nothing needs doing, show nothing.'
	},
	{
		pattern: '\\bNothing needs you\\b',
		flags: 'i',
		why: 'narrates an empty state.',
		instead: 'Show nothing, or name the next action.'
	},
	{
		pattern: '\\b(each|every) month\\b',
		flags: 'i',
		why: 'is wordy.',
		instead: 'Write "monthly".'
	},
	{
		pattern: '\\bdue on the\\b',
		flags: 'i',
		why: 'is wordy.',
		instead: 'Write "due 1st".'
	},
	{
		pattern: '\\bmoved from\\b',
		flags: 'i',
		why: 'narrates history the person did not ask for.',
		instead: 'Show the current value only.'
	},
	{
		pattern: '\\bBudge (checks|tracks|imports|syncs|keeps|watches|looks|uses|will)\\b',
		why: 'explains how Budge works inside.',
		instead: 'Say what the person sees or does next, or say nothing.'
	},
	{
		pattern: '\\bif (you|the bank)\\b',
		flags: 'i',
		why: 'is conditional advice.',
		instead: 'Show the action when it is needed instead of explaining when to use it.'
	},
	{
		pattern: ' · ',
		why: 'joins meta with middle dots.',
		instead: 'Use a comma or separate elements.'
	},
	{
		pattern: '\\b(Tip|Note):',
		why: 'labels an explanation.',
		instead: 'Cut the explanation.'
	}
].map(({ pattern, flags, why, instead }) => ({
	regex: new RegExp(pattern, (flags ?? '') + 'g'),
	why,
	instead
}));

export const EMPTY_STATE =
	/^(?:It has no Categories|No (?:Accounts|Transactions(?: waiting)?|Categories)(?: yet)?|Nothing matches .+|Feeds no .+ yet)[.!]?$/i;

const PROSE = [
	{ regex: /[\p{L}\p{N}%)"”’'][.!?]["”’)]?(?=\s|$)/u, why: 'ends a sentence' },
	{ regex: /\b(?:you|yours?|yourself)\b/iu, why: 'addresses the reader' },
	{ regex: /\bBudge\b/u, why: 'narrates what the app does' },
	{ regex: /\btry again\b/iu, why: 'gives an instruction' },
	{ regex: /\b\p{L}*n['’]t\b/iu, why: 'explains with a contraction' },
	{ regex: /\bsuch as\b/iu, why: 'explains by example' }
];

export function proseIn(text: string): string | undefined {
	const run = text.trim().replace(/\s+/g, ' ');
	if (run === 'Budge') return undefined;
	if (EMPTY_STATE.test(run)) return `"${run}" narrates an empty state.`;
	const found = PROSE.map(({ regex, why }) => ({ match: regex.exec(run)?.[0], why })).find(
		({ match }) => match !== undefined
	);
	return found && `"${run}" ${found.why}.`;
}
