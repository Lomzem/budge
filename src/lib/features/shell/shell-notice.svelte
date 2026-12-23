<script lang="ts">
	import type { Snippet } from 'svelte';

	import BrandMark from '$lib/shared/brand-mark.svelte';

	let { children }: { children: Snippet } = $props();
</script>

<main class="flex flex-1 flex-col items-center justify-center gap-4 p-4 text-center">
	<BrandMark class="size-12" />
	<h1 class="text-2xl font-bold tracking-tight">Budge</h1>
	<div class="flex min-h-24 flex-col items-center gap-3">{@render children()}</div>
</main>
