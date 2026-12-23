<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import CategoryPicker from '$lib/shared/category-picker.svelte';

	import { bulkPress } from './bulkPress';
	import { getComposer } from './composer.svelte';
	import type { RegisterController } from './register.svelte';
	import SelectAll from './select-all.svelte';
	import { counted } from './selection.svelte';

	let { register, compact }: { register: RegisterController; compact: boolean } = $props();

	const composer = getComposer();
	const { focus } = $derived(register);
	const press = $derived(bulkPress(register));

	function publishesItsHeight(bar: HTMLElement) {
		const root = document.documentElement;
		const observer = new ResizeObserver(() => {
			root.style.setProperty('--selection-bar-height', `${String(bar.offsetHeight)}px`);
		});
		observer.observe(bar);
		return () => {
			observer.disconnect();
			root.style.removeProperty('--selection-bar-height');
		};
	}
</script>

<div
	role="group"
	aria-label="Selection"
	data-selection-bar={compact ? 'docked' : 'top'}
	{@attach publishesItsHeight}
	{@attach compact && composer.dock}
	class={compact
		? 'fixed inset-x-0 bottom-0 z-40 border-t bg-background pb-safe'
		: 'sticky top-0 z-20 border-b bg-background py-2'}
>
	<div class={compact ? 'flex flex-col px-4 py-2' : 'flex flex-wrap items-center gap-x-3 gap-y-2'}>
		<div class="flex flex-1 items-center gap-2">
			{#if compact}<span class="-ml-3 flex"><SelectAll {register} /></span>{/if}
			<p aria-live="polite" class="min-w-0 truncate text-sm font-medium">
				{register.selected.length} selected
			</p>
			<Button
				variant="ghost"
				aria-label="Clear selection"
				disabled={!register.selecting}
				onclick={() => {
					register.clearSelection();
				}}
			>
				Clear
			</Button>
			<span class={compact ? 'ml-auto' : 'order-first'}>
				<Button
					bind:ref={focus.doneButton}
					variant={compact ? 'ghost' : 'outline'}
					onclick={() => register.stopSelecting()}
				>
					Done
				</Button>
			</span>
		</div>
		<div class={['flex items-center gap-2', compact && '*:min-w-0 *:flex-1']}>
			<div class="sm:w-40">
				<CategoryPicker
					bind:value={register.bulkPick}
					aria-label="Category for {counted(register.categorizable.length, 'selected Transaction')}"
					placeholder="Categorize"
					shown={register.categorizingMany ? 'Saving…' : undefined}
					disabled={register.bulkCategoryBlocked}
					choices={register.bulkChoices}
					optIn={{ label: 'Approve them too', accepts: () => true }}
					onValueChange={(option: string, approveToo: boolean) =>
						void register.categorizeSelected(option, approveToo)}
				/>
			</div>
			<Button
				bind:ref={focus.approveAllButton}
				variant="outline"
				aria-disabled={register.approveAllBlocked}
				aria-keyshortcuts={register.selectedUnapproved.length > 0 ? 'Alt+A' : undefined}
				{...press}
				onclick={() => register.approveEvery()}
			>
				<span class={['text-left', !compact && 'min-w-36']}>
					{register.approvingAll ? 'Approving…' : register.approveAllLabel}
				</span>
			</Button>
		</div>
		{#if register.selectionNotes.length > 0}
			<ul class="flex w-full flex-wrap gap-x-4 pt-1 text-xs text-muted-foreground">
				{#each register.selectionNotes as note (note)}
					<li>{note}</li>
				{/each}
			</ul>
		{/if}
	</div>
</div>
