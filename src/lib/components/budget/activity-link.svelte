<script lang="ts">
	import { resolve } from '$app/paths';
	import { getAccounts } from '$lib/accounts.svelte';
	import type { BudgetView } from '$lib/budget.svelte';
	import { dayOfMonth } from '$lib/domain/dates';
	import { formatCents } from '$lib/domain/money';

	let {
		category,
		month
	}: {
		category: BudgetView['groups'][number]['categories'][number];
		month: string;
	} = $props();

	const accounts = getAccounts();
	const filter = $derived.by(() => {
		if (!category.payment) return { category: category.id };
		const cards = accounts.credit.filter((account) => account.name === category.name);
		if (cards.length === 1 && cards[0]) return { account: cards[0]._id };
		return undefined;
	});
</script>

{#if filter}
	{@const query = new URLSearchParams({
		...filter,
		from: dayOfMonth(month, 1),
		to: dayOfMonth(month, 31)
	})}
	<a
		class="inline-flex min-w-11 items-center justify-end rounded-sm underline underline-offset-4 hover:text-primary active:bg-pressed pointer-coarse:min-h-11"
		aria-label="Activity for {category.name}: {formatCents(category.activity)}"
		href="{resolve('/transactions')}?{query}"
	>
		{formatCents(category.activity)}
	</a>
{:else}
	{formatCents(category.activity)}
{/if}
