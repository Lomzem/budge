<script lang="ts">
	import { Progress } from '$lib/components/ui/progress';
	import type { TargetProgress } from './status';

	let { target, name }: { target: TargetProgress; name: string } = $props();
	const dated = $derived(target.definition.kind === 'byDate');
</script>

{#if dated}
	<span class="block text-xs whitespace-normal text-muted-foreground">This month's funding</span>
{/if}
<Progress
	value={Math.round(target.progress * 100)}
	max={100}
	aria-label={dated ? `${name}: This month's funding` : `${name} Target`}
/>
