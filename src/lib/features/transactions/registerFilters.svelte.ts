import { useQuery, type UseQueryReturn } from 'convex-svelte';

import { page } from '$app/state';
import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { getAccounts } from '$lib/features/accounts';
import { getShellQueries } from '$lib/features/shell';
import { keepInUrl } from '$lib/shared/keepInUrl';

import {
	BANK_CHANGES,
	filtersFromUrl,
	noFilters,
	offeredFilters,
	payeesForFilter,
	UNAPPROVED,
	UNCATEGORIZED,
	urlWithFilters,
	type PayeeOption,
	type TransactionFilterValues
} from './domain/transactionFilters';

const SEARCH_PAUSE_MS = 120;
const GROUP_PARAM = 'group';
const BY_PAYEE = 'payee';

const groupedIn = (url: URL) => url.searchParams.get(GROUP_PARAM) === BY_PAYEE;

function urlGrouped(url: URL, grouped: boolean) {
	if (grouped) url.searchParams.set(GROUP_PARAM, BY_PAYEE);
	else url.searchParams.delete(GROUP_PARAM);
	return url;
}

function categoryArgs(value: string) {
	if (value === '') return {};
	if (value === UNCATEGORIZED) return { uncategorized: true as const };
	return { categoryId: value as Id<'categories'> };
}

export class RegisterFilters {
	readonly #accounts = getAccounts();
	readonly #shell = getShellQueries();
	readonly #accountId: () => Id<'accounts'> | undefined;
	readonly #savedPayee: UseQueryReturn<typeof api.payees.functions.get>;
	values: TransactionFilterValues = $state(filtersFromUrl(page.url));
	byPayee = $state(groupedIn(page.url));
	#search = $state('');
	#arrivedAt = page.url;

	readonly typedSearch = $derived.by(() => this.values.search.trim());
	readonly #missingPayee = $derived.by(() => {
		const { payeeId } = this.values;
		const known = this.#shell.payees.data;
		return payeeId !== '' && known && !known.some((item) => item._id === payeeId)
			? payeeId
			: undefined;
	});
	readonly #payees = $derived.by(() =>
		payeesForFilter(this.#shell.payees.data, this.values.payeeId, this.#savedPayee.data)
	);
	readonly payeeOptions: PayeeOption[] = $derived.by(
		() => this.#payees ?? this.#shell.payees.data ?? []
	);
	readonly #offered = $derived.by(() => {
		const categories = this.#shell.categories.data;
		return offeredFilters(this.values, {
			accountIds: this.#accounts.loaded
				? this.#accounts.all.map((account) => account._id)
				: undefined,
			categoryIds: categories && [
				...(categories.readyToAssignId === null ? [] : [categories.readyToAssignId]),
				...categories.groups.flatMap((group) => group.categories.map((category) => category._id))
			],
			payeeIds: this.#payees?.map((payee) => payee._id)
		});
	});
	readonly #applied = $derived.by(() => this.#offered ?? noFilters);
	readonly settled = $derived.by(() => this.#offered !== undefined);
	readonly pending = $derived.by(() => !this.settled || this.typedSearch !== this.#search);
	readonly payeeFailed = $derived.by(
		() => this.#missingPayee !== undefined && this.#savedPayee.error !== undefined
	);
	readonly failed = $derived.by(() => this.#savedPayee.error !== undefined);
	readonly scopeAccountId = $derived.by(
		() =>
			this.#accountId() ??
			(this.#applied.accountId === '' ? undefined : (this.#applied.accountId as Id<'accounts'>))
	);
	readonly accountPending = $derived.by(
		() => this.#accountId() === undefined && this.values.accountId !== '' && !this.settled
	);
	readonly scope = $derived.by(() =>
		this.scopeAccountId === undefined ? {} : { accountId: this.scopeAccountId }
	);
	readonly args = $derived.by(() => {
		const applied = this.#applied;
		return {
			...(this.#search === '' ? {} : { search: this.#search }),
			...categoryArgs(applied.categoryId),
			...(applied.status === UNAPPROVED ? { approval: 'unapproved' as const } : {}),
			...(applied.status === BANK_CHANGES ? { bankChanges: true as const } : {}),
			...(applied.payeeId === '' ? {} : { payeeId: applied.payeeId as Id<'payees'> }),
			...(applied.from === '' ? {} : { from: applied.from }),
			...(applied.to === '' ? {} : { to: applied.to })
		};
	});
	readonly filtering = $derived.by(() => Object.keys(this.args).length > 0);
	readonly key = $derived.by(() => JSON.stringify([this.scope, this.args]));

	constructor(accountId: () => Id<'accounts'> | undefined) {
		this.#accountId = accountId;
		this.#search = this.values.search.trim();
		this.#savedPayee = useQuery(api.payees.functions.get, () =>
			this.#missingPayee === undefined ? 'skip' : { payeeId: this.#missingPayee }
		);
		$effect(() => {
			const url = page.url;
			if (url === this.#arrivedAt) return;
			this.#arrivedAt = url;
			this.values = filtersFromUrl(url);
			this.submitSearch();
			this.byPayee = groupedIn(url);
		});
		$effect(() => {
			if (this.typedSearch !== this.#search) return;
			keepInUrl(urlGrouped(urlWithFilters(new URL(location.href), this.values), this.byPayee));
		});
		$effect(() => {
			const offered = this.#offered;
			if (offered === undefined) return;
			const dropped = (['accountId', 'categoryId', 'payeeId'] as const).some(
				(key) => offered[key] !== this.values[key]
			);
			if (dropped) this.values = offered;
		});
		$effect(() => {
			const typed = this.typedSearch;
			if (typed === this.#search) return;
			if (typed === '') {
				this.#search = '';
				return;
			}
			const timer = setTimeout(() => (this.#search = typed), SEARCH_PAUSE_MS);
			return () => {
				clearTimeout(timer);
			};
		});
	}

	submitSearch() {
		this.#search = this.typedSearch;
	}
}
