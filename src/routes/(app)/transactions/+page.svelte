<script lang="ts">
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { resolve } from '$app/paths';
	import { getAccounts } from '$lib/accounts.svelte';
	import AccountDialog from '$lib/components/accounts/account-dialog.svelte';
	import RegisterHeading from '$lib/components/transactions/register-heading.svelte';
	import TransactionTable from '$lib/components/transactions/transaction-table.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { formatCents } from '$lib/domain/money';

	const accounts = getAccounts();
	const total = $derived(accounts.all.reduce((sum, account) => sum + account.balance, 0));
	let addOpen = $state(false);
</script>

<svelte:head>
	<title>Transactions · Budge</title>
</svelte:head>

{#snippet addAccount()}
	<Button variant="outline" onclick={() => (addOpen = true)}>
		<PlusIcon aria-hidden="true" />
		Add Account
	</Button>
{/snippet}

{#if accounts.all.length === 0}
	<h1 class="text-2xl font-bold tracking-tight">Transactions</h1>
	<div class="mt-4 flex flex-wrap gap-2">
		{@render addAccount()}
		<Button variant="outline" href={resolve('/bank')}>Connect a bank</Button>
	</div>
{:else}
	<TransactionTable>
		{#snippet header(actions)}
			<header class="flex items-start justify-between gap-2 sm:items-end">
				<div class="min-w-0">
					<RegisterHeading />
					<p class="text-sm text-muted-foreground sm:text-base">
						Net balance
						<span class="font-bold text-foreground">{formatCents(total)}</span>
					</p>
				</div>
				<div class="hidden sm:block">{@render addAccount()}</div>
				<div class="sm:hidden">
					<DropdownMenu.Root>
						<DropdownMenu.Trigger>
							{#snippet child({ props })}
								<Button variant="ghost" size="icon-lg" aria-label="Transactions actions" {...props}>
									<EllipsisIcon aria-hidden="true" />
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content align="end">
							{@render actions?.()}
							<DropdownMenu.Item onSelect={() => (addOpen = true)}>Add Account</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				</div>
			</header>
		{/snippet}
	</TransactionTable>
{/if}

<AccountDialog bind:open={addOpen} />
