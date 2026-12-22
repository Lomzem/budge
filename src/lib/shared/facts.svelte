<script lang="ts">
	import type { Fact } from './facts';

	let { facts, label }: { facts: readonly Fact[]; label?: string } = $props();
</script>

<dl aria-label={label} class="flex min-w-0 flex-col gap-2 text-sm tabular-nums">
	{#each facts as fact, index (index)}
		<div
			class={[
				'flex items-baseline justify-between gap-4',
				fact.tone === 'warning' && 'text-warning',
				fact.tone === 'destructive' && 'text-destructive'
			]}
		>
			<dt class={['min-w-0 break-words', fact.tone === undefined && 'text-muted-foreground']}>
				{fact.label}
			</dt>
			<dd class="min-w-0 text-right font-medium wrap-anywhere" data-testid={fact.testId}>
				{fact.value}
			</dd>
		</div>
	{/each}
</dl>
