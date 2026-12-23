import { getAccounts } from '$lib/features/accounts';
import { getAvailableNow } from '$lib/features/budget';
import { getShellQueries } from '$lib/features/shell';
import type { Choices } from '$lib/shared/choices';

import { categoryChoices, transferChoices } from './categoryChoices';
import type { Row } from './registerRows.svelte';
import { optionOf, rowTransferAccounts, unlisted } from './transactionDraft';

type SavedCategory = NonNullable<Parameters<typeof categoryChoices>[2]>;

export class RowChoices {
	readonly #accounts = getAccounts();
	readonly #categories = getShellQueries().categories;
	readonly #available = getAvailableNow();
	readonly categories: Choices = $derived.by(() => this.#with(undefined));
	readonly #shared = $derived.by(() => ({
		categories: this.categories,
		accounts: this.#accounts.all,
		built: new Map<string, Choices>()
	}));

	for(row: Row): Choices {
		const { categories, accounts, built } = this.#shared;
		const saved = this.#unlistedCategoryOf(row);
		const transfers = row.startingBalance ? [] : rowTransferAccounts(row, accounts);
		const key = JSON.stringify([saved, transfers.map((account) => account._id)]);
		const known = built.get(key);
		if (known !== undefined) return known;
		const choices = [
			...(saved === undefined ? categories : this.#with(saved)),
			...transferChoices(transfers)
		];
		built.set(key, choices);
		return choices;
	}

	#with(saved: SavedCategory | undefined): Choices {
		return [
			{ value: optionOf({ kind: 'uncategorized' }), label: 'Uncategorized' },
			...categoryChoices(this.#categories.data, this.#available, saved)
		];
	}

	#unlistedCategoryOf({ categoryId, categoryName }: Row): SavedCategory | undefined {
		const list = this.#categories.data;
		if (categoryId === null || (list !== undefined && !unlisted(list, categoryId)))
			return undefined;
		return { id: categoryId, name: categoryName ?? '' };
	}
}
