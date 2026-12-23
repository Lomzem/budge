<script lang="ts">
	import { ScrollArea as ScrollAreaPrimitive } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import Scrollbar from '../scroll-area/scroll-area-scrollbar.svelte';

	let { children }: { children: Snippet } = $props();
</script>

<ScrollAreaPrimitive.Root data-slot="scroll-area" class="relative flex min-h-0 flex-1 flex-col">
	<ScrollAreaPrimitive.Viewport
		data-slot="dialog-body"
		class="min-h-0 flex-1 scroll-py-4 overscroll-contain"
	>
		<div class="flex flex-col gap-4 p-4">{@render children()}</div>
	</ScrollAreaPrimitive.Viewport>
	<Scrollbar orientation="vertical" />
</ScrollAreaPrimitive.Root>
