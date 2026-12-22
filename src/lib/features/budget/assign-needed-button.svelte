<script lang="ts">
	import type { Id } from '$convex/_generated/dataModel';
	import { getBudgetMonth } from './budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import { formatCents } from '$lib/shared/domain/money';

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
		variant?: 'default' | 'outline' | 'subtle';
		onassigned: (cents: number) => void;
	} = $props();

	const budget = getBudgetMonth();
	const source = $derived(label === undefined ? 'inspector' : 'table');
	const busy = $derived(budget.hasPendingBudgetMutation(budget.month, categoryId));
	const error = $derived(budget.fundingError(categoryId, source));
	const errorId = $props.id();
	let button: HTMLElement | null = $state(null);

	$effect(() => {
		if (error && document.activeElement === document.body) button?.focus();
	});

	async function assign() {
		const assigned = await budget.assignNeeded(categoryId, source);
		if (assigned !== undefined) onassigned(assigned);
	}
</script>

<Button
	bind:ref={button}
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
	<span id={errorId} role="alert" class="block text-xs whitespace-normal text-destructive">
		{error}
	</span>
{/if}
