<script lang="ts">
	import { resolve } from '$app/paths';
	import type { BudgetView } from './budget.svelte';
	import { dayOfMonth } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';

	let {
		category,
		month,
		quiet = false
	}: {
		category: BudgetView['groups'][number]['categories'][number];
		month: string;
		quiet?: boolean;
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
	class={[
		'inline-flex min-w-11 items-center justify-end rounded-sm underline-offset-4 hover:text-primary hover:underline active:bg-pressed pointer-coarse:min-h-11',
		!quiet && 'underline'
	]}
	aria-label="Activity for {category.name}: {formatCents(category.activity)}"
	href="{resolve('/transactions')}?{query}"
>
	{formatCents(category.activity)}
</a>
