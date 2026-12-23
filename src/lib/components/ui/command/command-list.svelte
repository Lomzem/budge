<script lang="ts">
	import { Command as CommandPrimitive, ScrollArea as ScrollAreaPrimitive } from 'bits-ui';
	import { cn, type WithoutChild } from '$lib/utils.js';
	import Scrollbar from '../scroll-area/scroll-area-scrollbar.svelte';

	let {
		ref = $bindable(null),
		class: className,
		children,
		height = 'popover',
		...restProps
	}: WithoutChild<CommandPrimitive.ListProps> & {
		height?: 'popover' | 'sheet' | 'fill';
	} = $props();
</script>

<CommandPrimitive.List
	bind:ref
	data-slot="command-list"
	class={cn(
		'flex min-h-0 flex-col outline-none',
		height === 'sheet' && 'h-sheet-list max-h-sheet-list flex-auto',
		height === 'popover' && 'max-h-72 flex-1',
		height === 'fill' && 'flex-1',
		className
	)}
	{...restProps}
>
	<ScrollAreaPrimitive.Root data-slot="scroll-area" class="relative flex min-h-0 flex-1 flex-col">
		<CommandPrimitive.Viewport>
			{#snippet child({ props })}
				<ScrollAreaPrimitive.Viewport
					{...props}
					data-slot={height === 'popover' ? 'scroll-area-viewport' : 'dialog-body'}
					class="min-h-0 flex-1 scroll-py-1 overscroll-contain p-1 focus-visible:-outline-offset-2"
				>
					{@render children?.()}
				</ScrollAreaPrimitive.Viewport>
			{/snippet}
		</CommandPrimitive.Viewport>
		<Scrollbar orientation="vertical" />
	</ScrollAreaPrimitive.Root>
</CommandPrimitive.List>
