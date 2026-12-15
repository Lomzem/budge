<script lang="ts">
	import type { Id } from '$convex/_generated/dataModel';
	import { attempt } from '$lib/attempt';
	import { getBudgetMonth } from '$lib/budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatCents } from '$lib/domain/money';

	let {
		categoryId,
		needed,
		label,
		size = 'wrap',
		variant = 'default',
		onassigned
	}: {
		categoryId: Id<'categories'>;
		needed: number;
		label?: string | undefined;
		size?: 'wrap' | 'xs';
		variant?: 'default' | 'outline';
		onassigned: (cents: number) => void;
	} = $props();

	const budget = getBudgetMonth();
	let error = $state('');
	const busy = $derived(budget.hasPendingBudgetMutation(budget.month, categoryId));

	async function assign() {
		error = '';
		const assigned = await attempt(() => budget.assignNeeded(categoryId));
		if (assigned.ok) onassigned(assigned.value);
		else error = assigned.error?.message ?? "Budge couldn't assign the money. Try again.";
	}
</script>

<Button {size} {variant} aria-label={label} disabled={busy} aria-busy={busy} onclick={assign}>
	{busy ? 'Saving…' : `Assign ${formatCents(needed)}`}
</Button>
{#if error}<span role="alert" class="block text-xs whitespace-normal text-destructive">
		{error}
	</span>{/if}
