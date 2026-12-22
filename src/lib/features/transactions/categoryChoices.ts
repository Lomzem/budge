import type { FunctionReturnType } from 'convex/server';

import type { api } from '$convex/_generated/api';
import type { Choices } from '$lib/shared/choices';
import { optionOf, unlisted, type AccountChoice } from './transactionEditor';

type CategoryList = FunctionReturnType<typeof api.categories.functions.list>;

export const TRANSFER_GROUP = 'Transfer to or from';

export function categoryChoices(
	list: CategoryList | undefined,
	saved?: { readonly id: string; readonly name: string | undefined }
): Choices {
	const keepSaved = saved !== undefined && (list === undefined || unlisted(list, saved.id));
	return [
		...(keepSaved ? [{ value: saved.id, label: saved.name ?? '' }] : []),
		...(list?.readyToAssignId ? [{ value: list.readyToAssignId, label: 'Ready to Assign' }] : []),
		...(list?.groups ?? []).map((group) => ({
			group: group.name,
			choices: group.categories.map((category) => ({ value: category._id, label: category.name }))
		}))
	];
}

export function transferChoices(accounts: readonly AccountChoice[]): Choices {
	if (accounts.length === 0) return [];
	return [
		{
			group: TRANSFER_GROUP,
			choices: accounts.map((account) => ({
				value: optionOf({ kind: 'transfer', accountId: account._id }),
				label: `Transfer: ${account.name}`
			}))
		}
	];
}

export function labelOf(choices: Choices, value: string): string | undefined {
	return choices
		.flatMap((entry) => ('group' in entry ? entry.choices : [entry]))
		.find((entry) => entry.value === value)?.label;
}

export function rememberCopy(
	choices: Choices,
	payee: string,
	remembered: string | null | undefined
): { readonly label: string; readonly hint: string } {
	const label = `Remember for ${payee}’s later imports`;
	if (remembered == null) return { label, hint: '' };
	return { label, hint: `Remembered now: ${labelOf(choices, remembered) ?? 'another Category'}.` };
}
