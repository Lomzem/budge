<script lang="ts">
	import SlidersHorizontalIcon from '@lucide/svelte/icons/sliders-horizontal';
	import XIcon from '@lucide/svelte/icons/x';
	import { tick, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import { getShellQueries } from '$lib/features/shell';
	import { getAccounts } from '$lib/features/accounts';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import type { Choices } from '$lib/shared/choices';
	import SelectField from '$lib/shared/select-field.svelte';
	import { formatDate, localToday } from '$lib/shared/domain/date';
	import {
		BANK_CHANGES,
		dateRangeOf,
		dateRanges,
		noFilters,
		UNAPPROVED,
		UNCATEGORIZED,
		withDateRange,
		type PayeeOption,
		type TransactionFilterValues
	} from './domain/transactionFilters';

	import { labelOf } from './categoryChoices';

	let {
		values,
		onchange,
		showAccount,
		payees,
		submitSearch,
		children
	}: {
		values: TransactionFilterValues;
		onchange: (changed: Partial<TransactionFilterValues>) => void;
		showAccount: boolean;
		payees: PayeeOption[];
		submitSearch: () => void;
		children: Snippet;
	} = $props();

	const accounts = getAccounts();
	const { categories } = getShellQueries();
	const active = $derived(Object.values(values).some((value) => value !== ''));
	let filtersOpen = $state(false);
	let searchInput: HTMLInputElement | null = $state(null);
	let filtersToggle: HTMLButtonElement | null = $state(null);
	let activeFilterList: HTMLElement | null = $state(null);

	const statusChoices: Choices = [
		{ value: '', label: 'Any status' },
		{ value: UNAPPROVED, label: 'Unapproved' },
		{ value: BANK_CHANGES, label: 'Bank changes' }
	];

	function payeeChoices(): Choices {
		return [
			{ value: '', label: 'Any Payee' },
			...payees.map((payee) => ({ value: payee._id, label: payee.name }))
		];
	}

	const dateRange = $derived(dateRangeOf(values, localToday()));
	let customBounds = $state<{ from: string; to: string } | null>(null);
	const editingCustomDates = $derived(
		customBounds?.from === values.from && customBounds.to === values.to
	);
	const dateChoice = $derived(editingCustomDates ? 'custom' : dateRange);

	function enter(filter: keyof TransactionFilterValues) {
		return (value: string) => {
			onchange({ [filter]: value });
		};
	}

	function editDate(bound: 'from' | 'to', value: string) {
		const bounds = { from: values.from, to: values.to, [bound]: value };
		onchange(bounds);
		customBounds = bounds;
	}

	function dateChoices(): Choices {
		return [
			{ value: '', label: 'Any dates' },
			...dateRanges,
			{ value: 'custom', label: 'Custom dates' }
		];
	}

	function datesLabel() {
		const preset = dateRanges.find((range) => range.value === dateRange);
		if (preset) return preset.label;
		if (values.to === '') return `From ${formatDate(values.from)}`;
		if (values.from === '') return `Until ${formatDate(values.to)}`;
		return `${formatDate(values.from)} – ${formatDate(values.to)}`;
	}

	interface ActiveFilter {
		readonly key: string;
		readonly label: string;
		readonly cleared: Partial<TransactionFilterValues>;
	}

	const activeFilters: ActiveFilter[] = $derived.by(() => {
		const named = (key: keyof TransactionFilterValues, label: string, choices: Choices) => {
			if (values[key] === '') return [];
			const name = labelOf(choices, values[key]);
			if (name === undefined) return [];
			return [{ key, label: `${label}: ${name}`, cleared: { [key]: '' } }];
		};
		return [
			...(showAccount
				? named(
						'accountId',
						'Account',
						accounts.all.map((account) => ({ value: account._id, label: account.name }))
					)
				: []),
			...named('categoryId', 'Category', categoryChoices()),
			...named('status', 'Status', statusChoices),
			...named('payeeId', 'Payee', payeeChoices()),
			...(dateRange === ''
				? []
				: [{ key: 'dates', label: `Dates: ${datesLabel()}`, cleared: { from: '', to: '' } }])
		];
	});
	const narrowed = $derived(activeFilters.length);

	async function removeFilter(filter: ActiveFilter, index: number) {
		if (filter.key === 'dates') customBounds = null;
		onchange(filter.cleared);
		await tick();
		const left = [...(activeFilterList?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
		(
			left[Math.min(index, left.length - 1)] ??
			(filtersToggle?.checkVisibility() ? filtersToggle : searchInput)
		)?.focus();
	}

	function categoryChoices(): Choices {
		const data = categories.data;
		return [
			{ value: '', label: 'Any Category' },
			{ value: UNCATEGORIZED, label: 'Uncategorized' },
			...(data?.readyToAssignId ? [{ value: data.readyToAssignId, label: 'Ready to Assign' }] : []),
			...(data?.groups ?? []).map((group) => ({
				group: group.name,
				choices: group.categories.map((category) => ({ value: category._id, label: category.name }))
			}))
		];
	}

	const roomy = new MediaQuery('(min-width: 480px)', true);
	function focusSearch(event: KeyboardEvent) {
		if (
			event.key !== '/' ||
			event.defaultPrevented ||
			event.metaKey ||
			event.ctrlKey ||
			event.altKey ||
			event.isComposing
		)
			return;
		if (
			event.target instanceof Element &&
			event.target.closest(
				'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="menu"], [role="dialog"], [role="alertdialog"]'
			)
		)
			return;
		if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
		event.preventDefault();
		searchInput?.focus();
		searchInput?.select();
	}
</script>

<svelte:window onkeydown={focusSearch} />

<form
	role="search"
	aria-label="Search and filter Transactions"
	class="@container flex flex-col gap-4"
	onsubmit={(event) => {
		event.preventDefault();
		submitSearch();
	}}
>
	<div class="flex items-end gap-2">
		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<div class="@max-md:sr-only">
				<Label for="transaction-search">Search</Label>
			</div>
			<Input
				id="transaction-search"
				bind:ref={searchInput}
				type="search"
				bind:value={() => values.search, enter('search')}
				aria-keyshortcuts="/"
				placeholder={roomy.current ? 'Payee, memo, or Bank Text' : 'Bank Text, Payee, memo'}
				onkeydown={(event) => {
					if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return;
					event.preventDefault();
					if (event.key === 'Escape') onchange({ search: '' });
					submitSearch();
				}}
				autocomplete="off"
			/>
		</div>
		{#if active}
			<div class="grid @md:min-w-24">
				<Button
					type="button"
					variant="ghost"
					onclick={() => {
						customBounds = null;
						onchange(noFilters);
						submitSearch();
						searchInput?.focus();
					}}
				>
					<XIcon aria-hidden="true" />
					<span class="@max-md:sr-only">Clear<span class="sr-only"> search and filters</span></span>
				</Button>
			</div>
		{/if}
		<div>
			<Button
				bind:ref={filtersToggle}
				type="button"
				variant="outline"
				aria-expanded={filtersOpen}
				aria-controls="transaction-filter-fields"
				onclick={() => (filtersOpen = !filtersOpen)}
			>
				<SlidersHorizontalIcon aria-hidden="true" />
				<span class="@max-md:sr-only">Filters</span>
				<span class={['text-left', narrowed > 0 ? 'min-w-4' : '@max-md:hidden @md:min-w-4']}>
					{narrowed > 0 ? narrowed : ''}
				</span>
			</Button>
		</div>
		{@render children()}
	</div>
	{#if activeFilters.length > 0}
		<ul bind:this={activeFilterList} aria-label="Active filters" class="flex flex-wrap gap-2">
			{#each activeFilters as filter, index (filter.key)}
				<li class="flex max-w-full min-w-0">
					<button
						type="button"
						class="inline-flex min-h-8 max-w-full min-w-0 items-center gap-1 rounded-sm px-1 text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
						onclick={() => removeFilter(filter, index)}
					>
						<span class="min-w-0 break-words">
							<span class="sr-only">Remove </span>{filter.label}
						</span>
						<XIcon aria-hidden="true" class="size-4 shrink-0" />
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	<div
		id="transaction-filter-fields"
		class={[
			'grid-cols-2 gap-3',
			dateChoice === 'custom' && showAccount && '@3xl:grid-cols-4 @6xl:grid-cols-7',
			dateChoice === 'custom' && !showAccount && '@3xl:grid-cols-3 @5xl:grid-cols-6',
			dateChoice !== 'custom' && showAccount && '@3xl:grid-cols-3 @4xl:grid-cols-5',
			dateChoice !== 'custom' && !showAccount && '@3xl:grid-cols-4',
			filtersOpen ? 'grid' : 'hidden'
		]}
	>
		{#if showAccount}
			<div class="col-span-2 flex min-w-0 flex-col gap-1 @3xl:col-span-1">
				<Label for="transaction-filter-account">Account</Label>
				<SelectField
					id="transaction-filter-account"
					wrap
					bind:value={() => values.accountId, enter('accountId')}
					choices={[
						{ value: '', label: 'All Accounts' },
						...accounts.all.map((account) => ({ value: account._id, label: account.name }))
					]}
				/>
			</div>
		{/if}
		<div class="flex min-w-0 flex-col gap-1">
			<Label for="transaction-filter-category">Category</Label>
			<CategoryPicker
				id="transaction-filter-category"
				wrap
				bind:value={() => values.categoryId, enter('categoryId')}
				choices={categoryChoices()}
			/>
		</div>
		<div class="flex min-w-0 flex-col gap-1">
			<Label for="transaction-filter-status">Status</Label>
			<SelectField
				id="transaction-filter-status"
				wrap
				bind:value={() => values.status, enter('status')}
				choices={statusChoices}
			/>
		</div>
		<div class="flex min-w-0 flex-col gap-1">
			<Label for="transaction-filter-payee">Payee</Label>
			<CategoryPicker
				id="transaction-filter-payee"
				wrap
				searchLabel="Search Payees"
				bind:value={() => values.payeeId, enter('payeeId')}
				choices={payeeChoices()}
			/>
		</div>
		<div class="flex min-w-0 flex-col gap-1">
			<Label for="transaction-filter-dates">Dates</Label>
			<SelectField
				id="transaction-filter-dates"
				wrap
				bind:value={
					() => dateChoice,
					(range: string) => {
						if (range === 'custom') {
							customBounds = { from: values.from, to: values.to };
							return;
						}
						customBounds = null;
						const preset = dateRanges.find((choice) => choice.value === range);
						onchange(withDateRange(values, preset?.value ?? '', localToday()));
					}
				}
				choices={dateChoices()}
			/>
		</div>
		{#if dateChoice === 'custom'}
			<div class="flex min-w-0 flex-col gap-1 @max-xs:col-span-2">
				<Label for="transaction-filter-from">From</Label>
				<Input
					id="transaction-filter-from"
					type="date"
					bind:value={
						() => values.from,
						(value: string) => {
							editDate('from', value);
						}
					}
				/>
			</div>
			<div class="flex min-w-0 flex-col gap-1 @max-xs:col-span-2">
				<Label for="transaction-filter-to">To</Label>
				<Input
					id="transaction-filter-to"
					type="date"
					bind:value={
						() => values.to,
						(value: string) => {
							editDate('to', value);
						}
					}
				/>
			</div>
		{/if}
	</div>
</form>
