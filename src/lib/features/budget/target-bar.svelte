<script lang="ts">
	import { Progress } from '$lib/components/ui/progress';
	import type { TargetProgress } from './status';

	let {
		target,
		name,
		quiet = false
	}: { target: TargetProgress; name: string; quiet?: boolean } = $props();
	const dated = $derived(target.definition.kind === 'byDate');
</script>

{#if dated && !quiet}
	<span class="block text-xs whitespace-normal text-muted-foreground">This month's funding</span>
{/if}
<Progress
	value={Math.round(target.progress * 100)}
	max={100}
	aria-label={dated ? `${name}: This month's funding` : `${name} Target`}
/>
