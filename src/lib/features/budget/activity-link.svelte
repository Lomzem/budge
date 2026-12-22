<script lang="ts">
	import { resolve } from '$app/paths';
	import type { BudgetView } from './budget.svelte';
	import { dayOfMonth } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';

	let {
		category,
		month
	}: {
		category: BudgetView['groups'][number]['categories'][number];
		month: string;
	} = $props();

	const query = $derived(
		new URLSearchParams({
			...(category.payment ? { account: category.payment.accountId } : { category: category.id }),
			from: dayOfMonth(month, 1),
			to: dayOfMonth(month, 31)
		})
	);
</script>

<a
	class="inline-flex min-w-11 items-center justify-end rounded-sm underline underline-offset-4 hover:text-primary active:bg-pressed pointer-coarse:min-h-11"
	aria-label="Activity for {category.name}: {formatCents(category.activity)}"
	href="{resolve('/transactions')}?{query}"
>
	{formatCents(category.activity)}
</a>
