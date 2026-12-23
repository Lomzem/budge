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

{#snippet addAccount()}
	<Button variant="outline" onclick={() => accountDialog?.open()}>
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
							<DropdownMenu.Item onSelect={() => accountDialog?.open()}>
								Add Account
							</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				</div>
			</header>
		{/snippet}
	</TransactionTable>
{/if}

<AccountDialog bind:this={accountDialog} />
