<script lang="ts">
	import * as Table from '$lib/components/ui/table';
	import { Button } from '$lib/components/ui/button';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';

	import { bankChangeLabel } from './domain/bankChanges';
	import { rowAction, type RegisterScope } from './domain/rowAction';
	import type { RegisterController } from './register.svelte';
	import { payeeOf, type Row } from './registerRows.svelte';
	import RowApprove from './row-approve.svelte';
	import RowCategory from './row-category.svelte';
	import RowCleared from './row-cleared.svelte';
	import { lacksCategory, registerDate } from './rowFacts';

	let { register, row, scope }: { register: RegisterController; row: Row; scope: RegisterScope } =
		$props();

	const payee = $derived(payeeOf(row));
	const byPayee = $derived(register.filters.byPayee);
	const action = $derived(rowAction(row, scope));
	const settled = $derived(!register.selectMode && action.kind === 'none');
	const bankChanges = $derived(row.bankRows.filter((bankRow) => bankRow.state !== 'linked'));
</script>

{#snippet headline()}
	<span
		class={['block min-w-0 truncate', !row.payeeName && !row.transfer && 'text-muted-foreground']}
	>
		{byPayee ? registerDate(row.date) : payee}
	</span>
{/snippet}

<Table.Cell colspan={settled ? 2 : undefined}>
	<div class="-my-1.5">
		<div class="flex items-start gap-2">
			{#if register.selectMode}
				<span class="min-h-11 min-w-0 flex-1 pt-1.5 pb-2 leading-5">
					{@render headline()}
				</span>
			{:else}
				<button
					data-edit={row._id}
					aria-disabled={register.isBusy(row)}
					aria-label="{payee}, {row.approved ? '' : 'Unapproved, '}edit Transaction on {formatDate(
						row.date
					)}"
					class="flex min-h-11 min-w-11 flex-1 items-start rounded-sm pt-1.5 pb-2 text-left leading-5 active:bg-pressed"
					onclick={() => {
						register.edit(row);
					}}
				>
					{@render headline()}
				</button>
			{/if}
			<span class="flex shrink-0 items-center gap-1.5 pt-1.5 leading-5 tabular-nums">
				{#if settled}<RowCleared {register} {row} still />{/if}
				{formatCents(row.amount)}
			</span>
		</div>
		<span class="sr-only">{row.approved ? 'Approved' : 'Unapproved'}</span>
		<div
			class="relative -mt-5 flex min-h-11 items-center gap-x-3 text-xs font-normal text-muted-foreground"
		>
			<span class={['min-w-0', lacksCategory(row) && 'text-warning']}>
				<RowCategory {register} {row} />
			</span>
			{#if scope === 'all'}<span class="min-w-0 shrink-99 truncate">{row.accountName}</span>{/if}
			{#if !byPayee}
				<time datetime={row.date} class="shrink-0 tabular-nums">{registerDate(row.date)}</time>
			{/if}
		</div>
		{#each bankChanges as bankRow (bankRow._id)}
			<span class="-mt-2 mb-2 block text-xs font-normal break-words whitespace-normal text-warning">
				{bankRow.state === 'removed' ? 'Bank status: Removed' : bankChangeLabel(row, bankRow)}
			</span>
		{/each}
	</div>
</Table.Cell>
{#if !register.selectMode && !settled}
	<Table.Cell width="trailing">
		<div class="-my-1.5 flex min-h-11 items-center justify-center">
			{#if action.kind === 'review'}
				<Button
					variant="ghost"
					data-bank-action={row._id}
					aria-disabled={register.isBusy(row)}
					aria-label="Review {payee}, {formatDate(row.date)}"
					onclick={() => {
						register.edit(row);
					}}
				>
					Review
				</Button>
			{:else if action.kind === 'approve'}
				<RowApprove {register} {row} />
			{:else}
				<RowCleared {register} {row} />
			{/if}
		</div>
	</Table.Cell>
{/if}
