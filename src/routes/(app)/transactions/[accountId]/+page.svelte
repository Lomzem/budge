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
	import RegisterHeading from '$lib/components/transactions/register-heading.svelte';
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
	{#key account._id}
		<TransactionTable accountId={account._id}>
			{#snippet header(actions)}
				<header class="flex flex-col gap-1">
					<div class="flex flex-wrap items-start justify-between gap-x-3 sm:items-center">
						<div class="flex w-full min-w-0 items-center justify-between gap-1 sm:w-auto">
							<RegisterHeading {account} />
							<DropdownMenu.Root>
								<DropdownMenu.Trigger>
									{#snippet child({ props })}
										<Button
											bind:ref={actionsButton}
											variant="ghost"
											size="icon-lg"
											aria-label="{account.name} actions"
											{...props}
										>
											<EllipsisIcon aria-hidden="true" />
										</Button>
									{/snippet}
								</DropdownMenu.Trigger>
								<DropdownMenu.Content
									align="end"
									collisionPadding={{ top: 8, left: 8, right: 8, bottom: 80 }}
								>
									{#if actions}
										<DropdownMenu.Item onSelect={() => (reconcileOpen = true)}>
											Reconcile
										</DropdownMenu.Item>
										{@render actions()}
										<DropdownMenu.Separator />
									{/if}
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
						<span id="account-kind" class="sr-only">
							{account.kind === 'creditCard' ? 'Credit card' : 'Cash'} Account
						</span>
						<div class="flex flex-wrap items-center gap-x-3">
							<p class="flex items-baseline gap-1 text-sm text-muted-foreground">
								Balance
								<span
									data-testid="account-balance"
									class={[
										'font-bold text-foreground sm:text-2xl',
										account.kind === 'cash' && account.balance < 0 && 'text-destructive'
									]}
								>
									{formatCents(account.balance)}
								</span>
							</p>
							<p
								data-testid="last-reconciled"
								class={[
									'text-xs text-muted-foreground sm:text-sm',
									!account.lastReconciledOn && 'sr-only'
								]}
							>
								{#if account.lastReconciledOn}
									Reconciled <time datetime={account.lastReconciledOn}>
										{formatDate(account.lastReconciledOn)}
									</time>
								{:else}
									Not reconciled yet
								{/if}
							</p>
							<div class="hidden sm:block">
								<Button variant="outline" onclick={() => (reconcileOpen = true)}>Reconcile</Button>
							</div>
						</div>
					</div>
					{#if feeders.length}
						<div data-testid="account-sync">
							{#each feeders as { connection, attention } (connection._id)}
								<a
									href="{resolve('/bank')}#connection-{connection._id}"
									aria-label={connection.name}
									aria-describedby={attention === null
										? undefined
										: `account-sync-${connection._id}`}
									class="flex min-h-11 flex-wrap items-center gap-x-1 rounded-sm text-xs text-muted-foreground hover:bg-accent active:bg-pressed sm:min-h-6 sm:text-sm pointer-coarse:min-h-11"
								>
									<span>{formatSynced(connection.lastSyncedAt, bank.now)} from</span>
									<span
										class="font-medium wrap-anywhere text-foreground underline underline-offset-4"
									>
										{connection.name}
									</span>
									{#if attention !== null}
										<span id="account-sync-{connection._id}" class="font-medium text-warning">
											{attention}
										</span>
									{/if}
								</a>
							{/each}
						</div>
					{/if}
				</header>
			{/snippet}
		</TransactionTable>
	{/key}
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
