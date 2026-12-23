<script lang="ts">
	import * as Table from '$lib/components/ui/table';
	import { Button } from '$lib/components/ui/button';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';

	import { bankChangeLabel } from './domain/bankChanges';
	import type { RegisterScope } from './domain/rowAction';
	import type { RegisterController } from './register.svelte';
	import { payeeOf, type Row } from './registerRows.svelte';
	import RowApprove from './row-approve.svelte';
	import RowCategory from './row-category.svelte';
	import RowCleared from './row-cleared.svelte';
	import { lacksCategory, registerDate } from './rowFacts';

	let { register, row, scope }: { register: RegisterController; row: Row; scope: RegisterScope } =
		$props();

	const payee = $derived(payeeOf(row));
	const allAccounts = $derived(scope === 'all');
	const byPayee = $derived(register.filters.byPayee);
	const categoryTone = $derived(lacksCategory(row) ? 'text-warning' : '');
	const flagged = $derived(row.bankRows.filter((bankRow) => bankRow.state !== 'linked'));
	const bankChange = $derived(
		flagged.length === 1 && !register.selectMode ? flagged[0] : undefined
	);
</script>

{#snippet headline()}
	{#if byPayee}
		<time datetime={row.date} class="font-normal text-muted-foreground tabular-nums">
			{registerDate(row.date)}
		</time>
	{:else}
		<span
			class={[
				'break-words whitespace-normal @4xl:line-clamp-1',
				register.isHeld(row) && 'font-medium',
				row.payeeName === null && !row.transfer && 'text-muted-foreground'
			]}
		>
			{payee}
		</span>
	{/if}
{/snippet}

{#snippet approval()}
	{#if !row.approved && !register.selectMode}
		<span class="-my-1 flex pointer-coarse:-my-2.5"><RowApprove {register} {row} /></span>
	{/if}
{/snippet}

{#if !byPayee}
	<Table.Cell numeric showFrom="2xl">
		<time datetime={row.date} class="block truncate font-normal text-muted-foreground">
			{registerDate(row.date)}
		</time>
	</Table.Cell>
{/if}
{#if allAccounts}
	<Table.Cell showFrom="5xl">
		<span class="block truncate">{row.accountName}</span>
	</Table.Cell>
{/if}
<Table.Cell>
	{#if register.selectMode}
		<span class="block pointer-coarse:min-h-11">{@render headline()}</span>
	{:else}
		<button
			data-edit={row._id}
			aria-disabled={register.isBusy(row)}
			aria-label="{payee}, {row.approved ? '' : 'Unapproved, '}edit Transaction on {formatDate(
				row.date
			)}"
			class="block max-w-full min-w-11 rounded-sm text-left hover:underline active:bg-pressed pointer-coarse:min-h-11"
			onclick={() => {
				register.edit(row);
			}}
		>
			{@render headline()}
		</button>
	{/if}
	<span class="sr-only">{row.approved ? 'Approved' : 'Unapproved'}</span>
	{#each flagged as bankRow (bankRow._id)}
		<span class="block text-xs font-normal break-words whitespace-normal text-warning">
			{bankRow.state === 'removed' ? 'Bank status: Removed' : bankChangeLabel(row, bankRow)}
		</span>
	{/each}
	<span
		class="flex min-w-0 flex-wrap gap-x-2 text-xs font-normal text-muted-foreground @4xl:hidden"
	>
		{#if !byPayee}
			<time datetime={row.date} class="shrink-0 tabular-nums @2xl:hidden">
				{registerDate(row.date)}
			</time>
		{/if}
		<span class={['min-w-0 break-words whitespace-normal', categoryTone]}>
			<RowCategory {register} {row} />
		</span>
	</span>
	{#if allAccounts}
		<span class="block text-xs font-normal break-words text-muted-foreground @5xl:hidden">
			{row.accountName}
		</span>
	{/if}
	{#if row.memo}
		<span
			class={[
				'block truncate text-xs font-normal text-muted-foreground',
				allAccounts ? '@8xl:hidden' : '@6xl:hidden'
			]}
		>
			{row.memo}
		</span>
	{/if}
	{#if bankChange}
		<span class="mt-2 mb-1 flex flex-wrap gap-2 font-normal">
			{#if bankChange.state === 'changed'}
				<Button
					data-bank-action={row._id}
					size="sm"
					variant="outline"
					aria-disabled={register.resolving}
					aria-label="Use the bank's {bankChange.amount !== row.amount
						? formatCents(bankChange.amount)
						: formatDate(bankChange.date)}: {payee}, {formatDate(row.date)}"
					onclick={() => register.resolve(row, bankChange._id, 'bank')}
				>
					Use the bank's
				</Button>
			{:else}
				<Button
					data-bank-action={row._id}
					size="sm"
					variant="outline"
					aria-disabled={register.resolving}
					aria-label="Delete it: {payee}, {formatDate(row.date)}"
					onclick={() => {
						register.askToRemove(row, bankChange._id);
					}}
				>
					Delete it
				</Button>
			{/if}
			<Button
				size="sm"
				variant="outline"
				aria-disabled={register.resolving}
				aria-label="Keep mine: {payee}, {formatDate(row.date)}"
				onclick={() => register.resolve(row, bankChange._id, 'mine')}
			>
				Keep mine
			</Button>
		</span>
	{/if}
</Table.Cell>
<Table.Cell showFrom="4xl">
	<span class={['block min-w-0 break-words whitespace-normal', categoryTone]}>
		<RowCategory {register} {row} />
	</span>
</Table.Cell>
<Table.Cell showFrom={allAccounts ? '8xl' : '6xl'}>
	<span class="block truncate">{row.memo ?? ''}</span>
</Table.Cell>
<Table.Cell align="end" numeric>
	{formatCents(row.amount)}
	{#if !row.approved || register.isHeld(row)}
		<span class="mt-2 flex min-h-8 items-center justify-end @2xl:hidden pointer-coarse:min-h-11">
			{@render approval()}
		</span>
	{/if}
</Table.Cell>
<Table.Cell align="center">
	<span class="flex h-6 items-center justify-center pointer-coarse:h-7">
		<RowCleared {register} {row} still={register.selectMode} />
	</span>
</Table.Cell>
<Table.Cell showFrom="2xl">
	{@render approval()}
</Table.Cell>
