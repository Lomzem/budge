<script lang="ts">
	import { Popover as PopoverPrimitive } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';
	import PopoverPortal from './popover-portal.svelte';
	import type { ComponentProps } from 'svelte';

	let {
		ref = $bindable(null),
		class: className,
		sideOffset = 4,
		collisionPadding = 8,
		align = 'start',
		size = 'default',
		portalProps,
		...restProps
	}: PopoverPrimitive.ContentProps & {
		size?: 'default' | 'wide';
		portalProps?: WithoutChildrenOrChild<ComponentProps<typeof PopoverPortal>>;
	} = $props();
</script>

<PopoverPortal {...portalProps}>
	<PopoverPrimitive.Content
		bind:ref
		data-slot="popover-content"
		{sideOffset}
		{collisionPadding}
		{align}
		class={cn(
			'z-50 flex max-h-(--bits-popover-content-available-height) max-w-(--bits-popover-content-available-width) min-w-(--bits-popover-anchor-width) origin-(--bits-popover-content-transform-origin) flex-col overflow-hidden rounded-lg bg-popover text-sm text-popover-foreground shadow-lg ring-1 ring-border outline-hidden transition-none duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95',
			size === 'wide' ? 'w-80' : 'w-72',
			className
		)}
		{...restProps}
	/>
</PopoverPortal>
