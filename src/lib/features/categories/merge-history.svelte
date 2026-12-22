<script lang="ts">
	import type { FunctionReturnType } from 'convex/server';

	import type { api } from '$convex/_generated/api';
	import Facts from '$lib/shared/facts.svelte';

	type Preview = FunctionReturnType<typeof api.categories.functions.mergePreview>;

	let {
		preview,
		source,
		destination
	}: { preview: Preview; source: string; destination: string | undefined } = $props();

	function amount(count: Preview['transactions']) {
		return typeof count === 'number' ? String(count) : `${String(count.moreThan)}+`;
	}

	function months(count: Preview['assignedMonths']) {
		return `${amount(count)} ${count === 1 ? 'month' : 'months'}`;
	}
</script>

<Facts
	label="Merge preview"
	facts={[
		{ label: 'History', value: `${source} → ${destination ?? '…'}` },
		{ label: 'Transactions', value: amount(preview.transactions) },
		{ label: 'Split lines', value: amount(preview.splitLines) },
		{ label: 'Assignments', value: months(preview.assignedMonths) },
		...(preview.removesTarget
			? [{ label: 'Target', value: 'Removed', tone: 'destructive' as const }]
			: []),
		{ label: source, value: 'Deleted permanently', tone: 'destructive' }
	]}
/>
