<script lang="ts">
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { resolve } from '$app/paths';
	import { getAccounts, AccountDialog } from '$lib/features/accounts';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { formatCents } from '$lib/shared/domain/money';

	import RegisterHeading from './register-heading.svelte';
	import TransactionTable from './transaction-table.svelte';

	const accounts = getAccounts();
	const total = $derived(accounts.all.reduce((sum, account) => sum + account.balance, 0));
	let accountDialog: { open: () => void } | undefined = $state();
</script>

<svelte:head>
	<title>Transactions · Budge</title>
</svelte:head>

{#if accounts.all.length === 0}
	<h1 class="text-2xl font-bold tracking-tight">Transactions</h1>
	<div class="mt-4 flex flex-wrap gap-2">
		<Button variant="outline" onclick={() => accountDialog?.open()}>
			<PlusIcon aria-hidden="true" />
			Add Account
		</Button>
		<Button variant="outline" href={resolve('/bank')}>Connect a bank</Button>
	</div>
{:else}
	<TransactionTable>
		{#snippet header(actions)}
			<header class="flex items-center gap-x-3">
				<RegisterHeading />
				<p class="ml-auto shrink-0 text-muted-foreground sm:ml-3">
					<span class="max-sm:sr-only">Net balance</span>
					<span class="text-lg font-bold text-foreground sm:text-xl">{formatCents(total)}</span>
				</p>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Button
								variant="ghost"
								size="icon-lg"
								aria-label="Transactions actions"
								data-register-actions
								{...props}
							>
								<EllipsisIcon aria-hidden="true" />
							</Button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end">
						{@render actions()}
						<DropdownMenu.Separator />
						<DropdownMenu.Item onSelect={() => accountDialog?.open()}>
							Add Account
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</header>
		{/snippet}
	</TransactionTable>
{/if}

<AccountDialog bind:this={accountDialog} />
