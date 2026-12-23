import type { FunctionReturnType } from 'convex/server';

import type { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import type { AvailableNow } from '$lib/features/budget';
import type { Choices } from '$lib/shared/choices';
import { optionOf, unlisted, type AccountChoice } from './transactionDraft';

type CategoryList = FunctionReturnType<typeof api.categories.functions.list>;

export const TRANSFER_GROUP = 'Transfer';

export function categoryChoices(
	list: CategoryList | undefined,
	available: Pick<AvailableNow, 'of'>,
	saved?: { readonly id: Id<'categories'>; readonly name: string | undefined }
): Choices {
	const keepSaved = saved !== undefined && (list === undefined || unlisted(list, saved.id));
	return [
		...(keepSaved
			? [{ value: saved.id, label: saved.name ?? '', cents: available.of(saved.id) }]
			: []),
		...(list?.readyToAssignId ? [{ value: list.readyToAssignId, label: 'Ready to Assign' }] : []),
		...(list?.groups ?? []).map((group) => ({
			group: group.name,
			choices: group.categories.map((category) => ({
				value: category._id,
				label: category.name,
				cents: available.of(category._id)
			}))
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
): { readonly label: string; readonly current: string | undefined } {
	return {
		label: `Remember for ${payee}’s later imports`,
		current:
			remembered == null ? undefined : (labelOf(choices, remembered) ?? 'Category unavailable')
	};
}
