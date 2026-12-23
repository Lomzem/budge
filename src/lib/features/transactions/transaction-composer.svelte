<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	import { afterNavigate } from '$app/navigation';
	import { Button } from '$lib/components/ui/button';
	import ReloadButton from '$lib/shared/reload-button.svelte';

	import { Composer, setComposer } from './composer.svelte';

	let { children }: { children: Snippet } = $props();

	const composer = new Composer();
	setComposer(composer);
	const Sheet = $derived(composer.Sheet);

	onMount(() => composer.mount());
	afterNavigate(({ from, to }) => {
		if (from && from.url.pathname !== to?.url.pathname) composer.leavePage();
	});

	export function add() {
		composer.add();
	}

	export function docked() {
		return composer.docked;
	}
</script>

{@render children()}
<Sheet />
{#if composer.showsBar}
	<div
		class="fixed inset-x-4 bottom-clear z-30 mx-auto flex max-w-md items-center justify-between gap-3 rounded-md border border-destructive bg-popover px-4 py-3 text-sm text-destructive shadow-lg"
	>
		{#if composer.refused}
			{@const { draft, problem } = composer.refused}
			<p role="alert" class="min-w-0 break-words">
				{draft.payee.trim() || 'Transaction'}: {problem.message}
			</p>
			<Button
				variant="outline"
				onclick={() => {
					composer.review();
				}}
			>
				Review
			</Button>
		{:else}
			<p role="alert">Add Transaction: Unavailable</p>
			<ReloadButton />
		{/if}
	</div>
{:else if composer.receipt !== ''}
	<p
		role="status"
		class="pointer-events-none fixed inset-x-4 bottom-clear z-30 mx-auto max-w-sm rounded-md border bg-popover px-4 py-2 text-sm break-words shadow-lg"
	>
		{composer.receipt}
	</p>
{/if}
