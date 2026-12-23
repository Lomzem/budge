<script lang="ts">
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';

	import type { RegisterController } from './register.svelte';
	import { payeeOf, type Row } from './registerRows.svelte';
	import { categoryOf } from './rowFacts';
	import { savedOptionOf } from './transactionDraft';

	let { register, row }: { register: RegisterController; row: Row } = $props();

	const payee = $derived(payeeOf(row));
	const category = $derived(categoryOf(row));
	const matchingLines = $derived(
		(row.splits ?? []).filter((line) => line.categoryId === register.filters.args.categoryId)
	);
</script>

{#if row.splits}
	{category}
	{#each matchingLines as line, index (index)}
		<span class="block tabular-nums">{line.categoryName} {formatCents(line.amount)}</span>
	{/each}
{:else if register.selectMode}
	{category}
{:else}
	<CategoryPicker
		inline
		disabled={register.isPickerLocked(row)}
		data-category={row._id}
		aria-label="{register.isSaving(row, 'category')
			? 'Saving'
			: category}, Category of {payee} on {formatDate(row.date)}"
		searchLabel={row.startingBalance ? 'Search Categories' : 'Search Categories and Transfers'}
		value={savedOptionOf(row)}
		shown={category}
		choices={register.choicesFor(row)}
		optIn={register.rememberingFor(row)}
		context={{ title: payee, amount: formatCents(row.amount) }}
		onValueChange={(option: string, remember: boolean) => {
			register.pickCategory(row, option, remember);
		}}
	/>
{/if}
