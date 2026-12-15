<script lang="ts">
	import type { FunctionReturnType } from 'convex/server';

	import type { api } from '$convex/_generated/api';

	let { preview }: { preview: FunctionReturnType<typeof api.categories.mergePreview> } = $props();

	const rows = $derived([
		{ label: 'Transactions', count: preview.transactions },
		{ label: 'Split lines', count: preview.splitLines },
		{ label: 'Months with assignments', count: preview.assignedMonths }
	]);
</script>

<dl class="grid grid-cols-3 gap-x-3 gap-y-1 tabular-nums">
	{#each rows as { label, count } (label)}
		<dt class="col-span-2">{label}</dt>
		<dd class="text-right">{typeof count === 'number' ? count : `${String(count.moreThan)}+`}</dd>
	{/each}
</dl>
{#if rows.some(({ count }) => typeof count !== 'number')}
	<p>All history moves to the selected Category.</p>
{/if}
