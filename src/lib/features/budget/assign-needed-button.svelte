<script lang="ts">
	import { tick } from 'svelte';

	import type { Id } from '$convex/_generated/dataModel';
	import { getBudgetMonth } from './budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatCents } from '$lib/shared/domain/money';
	import { firstVisible } from '$lib/shared/focusReturn';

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
		variant?: 'default' | 'outline' | 'ghost';
		onassigned: (cents: number) => void;
	} = $props();

	const budget = getBudgetMonth();
	const source = $derived(label === undefined ? 'inspector' : 'table');
	const busy = $derived(budget.assignment(budget.month, categoryId).pending);
	const error = $derived(budget.fundingError(categoryId, source));
	const errorId = $props.id();
	const buttonKey = $derived(`${source}-${categoryId}`);

	async function assign() {
		const id = categoryId;
		const from = source;
		const retry = `[data-assign-needed="${buttonKey}"]`;
		const assigned = await budget.assignNeeded(id, from);
		if (assigned !== undefined) {
			onassigned(assigned);
			return;
		}
		await tick();
		if (budget.fundingError(id, from) && document.activeElement === document.body)
			firstVisible([retry])?.focus();
	}
</script>

<Button
	data-assign-needed={buttonKey}
	{size}
	{variant}
	aria-label={label}
	aria-describedby={error ? errorId : undefined}
	disabled={busy}
	aria-busy={busy}
	onclick={assign}
>
	{busy ? 'Saving…' : `Assign ${formatCents(needed)}`}
</Button>
{#if error}
	<span id={errorId} role="alert" class="block w-full text-xs whitespace-normal text-destructive">
		{error}
	</span>
{/if}
