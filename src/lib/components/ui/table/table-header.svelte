<script lang="ts">
	import { cn, type WithElementRef } from '$lib/utils.js';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		ref = $bindable(null),
		class: className,
		children,
		labels = 'shown',
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLTableSectionElement>> & {
		labels?: 'shown' | 'spoken';
	} = $props();
</script>

<thead
	bind:this={ref}
	data-slot="table-header"
	class={cn('[&_tr]:border-b', labels === 'spoken' && 'sr-only', className)}
	{...restProps}
>
	{@render children?.()}
</thead>
