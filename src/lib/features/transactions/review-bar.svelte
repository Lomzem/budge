<script lang="ts">
	import { BANK_CHANGES, noFilters, UNAPPROVED } from './domain/transactionFilters';
	import { formatUnapprovedCount } from './domain/unapproved';

	import { bulkPress } from './bulkPress';
	import type { RegisterController } from './register.svelte';

	let { register, compact }: { register: RegisterController; compact: boolean } = $props();

	const { filters, focus } = $derived(register);
	const press = $derived(bulkPress(register));
	const plain =
		'min-h-9 shrink-0 rounded-sm text-left text-sm font-medium whitespace-nowrap underline-offset-4 hover:underline active:bg-pressed max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';

	function viewOf(status: string, label: string) {
		const { values } = filters;
		const shown = { ...noFilters, accountId: values.accountId, status };
		return {
			label,
			active:
				JSON.stringify(Object.entries(values).sort()) ===
				JSON.stringify(Object.entries(shown).sort()),
			show: () => {
				filters.change(status === '' ? noFilters : shown);
			}
		};
	}

	const views = $derived([
		viewOf('', 'All'),
		...(register.unapprovedCount > 0
			? [viewOf(UNAPPROVED, `Unapproved ${formatUnapprovedCount(register.unapprovedCount)}`)]
			: []),
		...(register.bankChangeCount > 0
			? [viewOf(BANK_CHANGES, `Bank changes ${String(register.bankChangeCount)}`)]
			: [])
	]);
</script>

<div class={['flex flex-wrap items-center gap-x-5', !register.countsReady && 'invisible']}>
	<div class="flex flex-wrap items-center gap-x-3 max-sm:w-full sm:gap-x-5">
		<div role="group" aria-label="Review" class="contents">
			{#each views as view (view.label.split(' ')[0])}
				<button
					type="button"
					aria-pressed={view.active}
					class={[
						plain,
						'text-muted-foreground aria-pressed:text-foreground aria-pressed:underline'
					]}
					onclick={view.show}
				>
					{view.label}
				</button>
			{/each}
		</div>
		<button
			bind:this={focus.selectButton}
			type="button"
			class={[plain, 'max-sm:ml-auto']}
			onclick={() => register.startSelecting()}
		>
			Select
		</button>
	</div>
	<div
		class={[
			'flex min-h-11 min-w-0 flex-1 items-center justify-end gap-x-4 max-xl:basis-full sm:gap-x-5',
			filters.filtering && 'max-xs:flex-wrap'
		]}
	>
		<div
			aria-live="polite"
			class={[
				'flex h-11 min-w-0 flex-1 items-center gap-x-2 text-sm leading-5 text-muted-foreground max-sm:text-xs',
				filters.filtering && 'max-xs:basis-full'
			]}
		>
			{#if register.undoable}
				<p class="line-clamp-2 min-w-0 break-words">{register.undoable.text}</p>
				{#if register.undoable.kind !== 'undone'}
					<button
						bind:this={focus.undoButton}
						type="button"
						disabled={register.undoBlocked}
						class={[
							plain,
							'text-foreground underline disabled:pointer-events-none disabled:opacity-50'
						]}
						onclick={() => register.undo()}
					>
						Undo
					</button>
				{/if}
			{:else}
				<p class="line-clamp-2 min-w-0 break-words">{register.result}</p>
			{/if}
		</div>
		{#if register.offersTriage}
			<button
				type="button"
				class={[plain, 'text-primary', register.undoable && !filters.filtering && 'max-xs:hidden']}
				onclick={(event) => {
					register.triage.open(event.currentTarget);
				}}
			>
				{register.triageLabel}
			</button>
		{/if}
		{#if register.offersApproveAll}
			<button
				bind:this={focus.approveAllButton}
				type="button"
				class={[plain, 'text-primary aria-disabled:pointer-events-none aria-disabled:opacity-50']}
				aria-disabled={register.approveAllBlocked}
				{...press}
				onclick={() => register.approveEvery()}
			>
				<span
					class={['block text-left', !compact && (filters.filtering ? 'min-w-36' : 'min-w-28')]}
				>
					{register.approvingAll ? 'Approving…' : register.approveAllLabel}
				</span>
			</button>
		{/if}
	</div>
</div>
