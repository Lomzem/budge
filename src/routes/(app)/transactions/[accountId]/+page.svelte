<script lang="ts">
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';

	import { resolve } from '$app/paths';
	import { getAccounts, type Account } from '$lib/accounts.svelte';
	import { attempt } from '$lib/attempt';
	import {
		connectionsForAccount,
		getBankConnections,
		type Feed
	} from '$lib/bankConnections.svelte';
	import { labelOf } from '$lib/components/bank/held';
	import ReconcileDialog from '$lib/components/accounts/reconcile-dialog.svelte';
	import RenameAccountDialog from '$lib/components/accounts/rename-account-dialog.svelte';
	import StartingBalanceDialog from '$lib/components/accounts/starting-balance-dialog.svelte';
	import TransactionTable from '$lib/components/transactions/transaction-table.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { formatDate } from '$lib/domain/dates';
	import { formatSynced } from '$lib/domain/freshness';
	import { formatCents } from '$lib/domain/money';
	import { mainRegion } from '$lib/focusReturn';

	import type { PageProps } from './$types';

	let { params }: PageProps = $props();

	const accounts = getAccounts();
	const account = $derived(accounts.find(params.accountId));
	const bank = getBankConnections();
	const feeders = $derived(connectionsForAccount(bank.all, params.accountId));
	const feeds = $derived(feeders.flatMap((feeder) => feeder.feeds));
	let renameOpen = $state(false);
	let reconcileOpen = $state(false);
	let moveError = $state('');
	let startingBalance: { open: (account: Account) => void } | undefined = $state();

	let notice: { accountId: string; message: string } | undefined = $state();
	const noticeText = $derived(notice?.accountId === params.accountId ? notice.message : '');
	let actionsButton: HTMLButtonElement | null = $state(null);

	function dismiss() {
		notice = undefined;
		moveError = '';
		actionsButton?.focus();
	}

	async function stopSyncing(feed: Feed) {
		const accountId = params.accountId;
		moveError = '';
		const report = await bank.stopSyncing(feed);
		if (report.failed) moveError = report.text;
		else notice = { accountId, message: `${report.text} Bring it back from the Bank page.` };
	}

	function onReconciled(adjustment: number) {
		notice = {
			accountId: params.accountId,
			message:
				adjustment === 0
					? 'Reconciled. The balances matched.'
					: `Reconciled, with a Reconciliation Adjustment of ${formatCents(adjustment)}.`
		};
	}

	async function move(direction: -1 | 1) {
		if (!account) return;
		moveError = '';
		const accountId = account._id;
		const moved = await attempt(() => accounts.move(accountId, direction));
		if (!moved.ok) moveError = "Budge couldn't move the Account. Try again.";
	}

	function editStartingBalance(chosen: Account) {
		startingBalance?.open(chosen);
	}
</script>

<svelte:head>
	<title>{account?.name ?? 'Account'} · Budge</title>
</svelte:head>

{#if account}
	<div class="flex flex-col gap-3 sm:gap-4">
		<header class="flex flex-wrap items-end justify-between gap-x-8 gap-y-2 sm:gap-y-4">
			<div class="flex w-full min-w-0 flex-col sm:w-auto sm:gap-1">
				<div class="flex min-w-0 items-center gap-1 sm:-mr-2">
					<h1
						class="min-w-0 text-2xl font-bold tracking-tight break-words sm:truncate"
						aria-describedby="account-kind"
					>
						{account.name}
					</h1>
					<DropdownMenu.Root>
						<DropdownMenu.Trigger>
							{#snippet child({ props })}
								<Button
									bind:ref={actionsButton}
									variant="ghost"
									size="icon"
									aria-label="{account.name} actions"
									{...props}
								>
									<EllipsisIcon aria-hidden="true" />
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content align="start">
							<DropdownMenu.Item onSelect={() => (renameOpen = true)}>Rename</DropdownMenu.Item>
							<DropdownMenu.Item
								disabled={!accounts.canMove(account._id, -1)}
								onSelect={() => void move(-1)}
							>
								Move up
							</DropdownMenu.Item>
							<DropdownMenu.Item
								disabled={!accounts.canMove(account._id, 1)}
								onSelect={() => void move(1)}
							>
								Move down
							</DropdownMenu.Item>
							<DropdownMenu.Item
								onSelect={() => {
									editStartingBalance(account);
								}}
							>
								Starting balance
							</DropdownMenu.Item>
							{#if feeds.length > 0}
								<DropdownMenu.Separator />
							{/if}
							{#each feeds as feed (feed.connectionAccountId)}
								<DropdownMenu.Item onSelect={() => void stopSyncing(feed)}>
									Stop syncing {labelOf({ name: feed.bankName, mask: feed.mask })}
								</DropdownMenu.Item>
							{/each}
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				</div>
				<p id="account-kind" class="sr-only text-sm text-muted-foreground sm:not-sr-only">
					{account.kind === 'creditCard' ? 'Credit card' : 'Cash'} Account
				</p>
				{#if feeders.length}
					<div data-testid="account-sync">
						{#each feeders as { connection, attention } (connection._id)}
							<p
								class="flex min-h-11 flex-wrap items-center gap-x-1 text-sm text-muted-foreground sm:min-h-6 pointer-coarse:min-h-11"
							>
								<span>{formatSynced(connection.lastSyncedAt, bank.now)} from</span>
								<a
									href="{resolve('/bank')}#connection-{connection._id}"
									aria-describedby={attention === null
										? undefined
										: `account-sync-${connection._id}`}
									class="inline-flex min-h-11 min-w-11 items-center font-medium wrap-anywhere text-foreground underline underline-offset-4 hover:no-underline sm:min-h-6 pointer-coarse:min-h-11"
								>
									{connection.name}
								</a>
								{#if attention !== null}
									<span id="account-sync-{connection._id}" class="font-medium text-warning">
										{attention}
									</span>
								{/if}
							</p>
						{/each}
					</div>
				{/if}
			</div>
			<div
				class="grid w-full items-center gap-x-2 sm:flex sm:w-auto sm:flex-wrap sm:items-end sm:gap-x-6 sm:gap-y-3"
			>
				<div class="contents sm:flex sm:flex-col sm:items-end">
					<p class="col-start-1 row-start-1 text-sm font-bold">Balance</p>
					<p
						data-testid="account-balance"
						class={[
							'col-span-2 col-start-1 row-start-2 w-fit text-2xl font-bold',
							account.balance < 0 && 'text-destructive'
						]}
					>
						{formatCents(account.balance)}
					</p>
				</div>
				<div class="contents sm:flex sm:flex-col sm:items-start sm:gap-1">
					<p
						class="col-span-2 col-start-2 row-start-1 text-right text-sm text-muted-foreground sm:text-left"
						data-testid="last-reconciled"
					>
						{#if account.lastReconciledOn}
							Reconciled
							<time datetime={account.lastReconciledOn}>
								{formatDate(account.lastReconciledOn)}
							</time>
						{:else}
							Not reconciled yet
						{/if}
					</p>
					<div class="col-start-3 row-start-2 justify-self-end">
						<Button variant="outline" size="sm" onclick={() => (reconcileOpen = true)}>
							Reconcile
						</Button>
					</div>
				</div>
			</div>
		</header>
		{#key account._id}
			<TransactionTable accountId={account._id} />
		{/key}
	</div>
	<div
		class={noticeText === '' && moveError === ''
			? 'sr-only'
			: 'fixed inset-x-4 bottom-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-md border bg-popover py-2 pr-2 pl-4 text-sm shadow-lg lg:bottom-6'}
	>
		<div class="min-w-0 flex-1">
			<p role="status">{noticeText}</p>
			<p role="alert" class="text-destructive">{moveError}</p>
		</div>
		{#if noticeText !== '' || moveError !== ''}
			<Button variant="ghost" size="sm" onclick={dismiss}>Dismiss</Button>
		{/if}
	</div>
	<RenameAccountDialog bind:open={renameOpen} accountId={account._id} currentName={account.name} />
	<ReconcileDialog bind:open={reconcileOpen} {account} {onReconciled} />
	<StartingBalanceDialog bind:this={startingBalance} returnFocus={{ fallback: mainRegion }} />
{:else if accounts.loaded}
	<h1 class="text-2xl font-bold tracking-tight">No such Account</h1>
	<p class="mt-2">
		<a class="underline underline-offset-4 hover:no-underline" href={resolve('/transactions')}>
			All Transactions
		</a>
	</p>
{:else}
	<p role="status" class="text-muted-foreground">Loading…</p>
{/if}
