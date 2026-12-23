<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import LockIcon from '@lucide/svelte/icons/lock';

	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { formatDate } from '$lib/shared/domain/date';

	import type { RegisterController } from './register.svelte';
	import { payeeOf, type Row } from './registerRows.svelte';

	let {
		register,
		row,
		still = false
	}: { register: RegisterController; row: Row; still?: boolean } = $props();

	const payee = $derived(payeeOf(row));
	const saving = $derived(register.isSaving(row, 'cleared'));
</script>

{#if still && row.reconciled}
	<LockIcon aria-hidden="true" class="size-4 text-muted-foreground" />
	<span class="sr-only">Reconciled</span>
{:else if still && row.cleared}
	<CheckIcon aria-hidden="true" class="size-4 text-muted-foreground" />
	<span class="sr-only">Cleared</span>
{:else if !still && row.reconciled}
	<Button
		variant="ghost"
		size="icon"
		aria-label="Reconciled: {payee}, edit Transaction to unlock"
		aria-disabled={register.isBusy(row)}
		onclick={() => {
			register.edit(row);
		}}
	>
		<LockIcon aria-hidden="true" class="text-muted-foreground" />
		<span class="sr-only">Reconciled</span>
	</Button>
{:else if !still}
	<Checkbox
		look="quiet"
		bind:checked={() => row.cleared, (checked: boolean) => void register.setCleared(row, checked)}
		disabled={saving || register.isBusy(row)}
		aria-busy={saving}
		aria-label="Cleared: {payee}, {formatDate(row.date)}"
	/>
{/if}
