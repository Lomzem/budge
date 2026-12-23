<script lang="ts">
	import type { Snippet } from 'svelte';

	import Sidebar from './sidebar.svelte';
	import TabBar from './tab-bar.svelte';
	import type { SectionCounts } from './views';

	let {
		counts,
		accounts,
		onadd,
		showTabBar = true,
		children
	}: {
		counts?: SectionCounts | undefined;
		accounts?: Snippet | undefined;
		onadd?: (() => void) | undefined;
		showTabBar?: boolean;
		children?: Snippet | undefined;
	} = $props();
</script>

<a
	href="#main"
	class="sr-only rounded-md bg-background px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
>
	Skip to content
</a>
<div class="flex flex-1">
	<div class="hidden w-64 shrink-0 border-r bg-sidebar text-sidebar-foreground lg:block">
		<div class="sticky top-0 flex h-svh flex-col">
			<Sidebar {counts} {accounts} />
		</div>
	</div>
	<main
		id="main"
		tabindex="-1"
		class="mx-auto w-full max-w-screen-2xl min-w-0 flex-1 px-4 pt-5 pb-24 outline-none sm:px-6 lg:px-8 lg:pt-8 lg:pb-10"
	>
		{#if children}
			{@render children()}
		{:else}
			<p role="status" class="text-muted-foreground">Loading…</p>
		{/if}
	</main>
</div>
{#if showTabBar}<TabBar {counts} {onadd} />{/if}
