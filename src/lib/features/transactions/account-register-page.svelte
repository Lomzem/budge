<script lang="ts">
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';

	import { resolve } from '$app/paths';
	import {
		getAccounts,
		type Account,
		ReconcileDialog,
		RenameAccountDialog,
		StartingBalanceDialog
	} from '$lib/features/accounts';
	import { attempt } from '$lib/shared/attempt';
	import {
		connectionsForAccount,
		getBankConnections,
		type Feed,
		labelOf
	} from '$lib/features/bank';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatSynced } from '$lib/features/bank/domain/freshness';
	import { formatCents } from '$lib/shared/domain/money';
	import { mainRegion } from '$lib/shared/focusReturn';

	import RegisterHeading from './register-heading.svelte';
	import TransactionTable from './transaction-table.svelte';

	let { accountId }: { accountId: string } = $props();

	const accounts = getAccounts();
	const account = $derived(accounts.find(accountId));
	const bank = getBankConnections();
	const feeders = $derived(connectionsForAccount(bank.all, accountId));
	const feeds = $derived(feeders.flatMap((feeder) => feeder.feeds));
	let renameDialog: { open: () => void } | undefined = $state();
	let reconcileDialog: { open: () => void } | undefined = $state();
	let moveError = $state('');
	let startingBalance: { open: (account: Account) => void } | undefined = $state();

	let notice: { accountId: string; message: string; ignored?: boolean } | undefined = $state();
	const noticeText = $derived(notice?.accountId === accountId ? notice.message : '');
	let actionsButton: HTMLButtonElement | null = $state(null);

	function dismiss() {
		notice = undefined;
		moveError = '';
		actionsButton?.focus();
	}

	async function stopSyncing(feed: Feed) {
		const stoppedIn = accountId;
		moveError = '';
		const report = await bank.stopSyncing(feed);
		if (report.failed) moveError = report.text;
		else
			notice = {
				accountId: stoppedIn,
				message: report.text,
				ignored: true
			};
	}

	function onReconciled(adjustment: number) {
		notice = {
			accountId,
			message:
				adjustment === 0
					? `Reconciled ${formatCents(0)}`
					: `Reconciled, Reconciliation Adjustment ${formatCents(adjustment)}`
		};
	}

	async function move(direction: -1 | 1) {
		if (!account) return;
		moveError = '';
		const { _id } = account;
		const moved = await attempt(() => accounts.move(_id, direction));
		if (!moved.ok) moveError = 'Move failed';
	}

	function editStartingBalance(chosen: Account) {
		startingBalance?.open(chosen);
	}
</script>

<svelte:head>
	<title>{account?.name ?? 'Account'} · Budge</title>
</svelte:head>

{#snippet syncStatus()}
	{#if feeders.length}
		<div data-testid="account-sync" class="flex flex-wrap gap-x-3">
			{#each feeders as { connection, attention } (connection._id)}
				<a
					href="{resolve('/bank')}#connection-{connection._id}"
					aria-label="{formatSynced(connection.lastSyncedAt, bank.now)} from {connection.name}"
					aria-describedby={attention === null ? undefined : `account-sync-${connection._id}`}
					class="flex min-h-6 flex-wrap items-center gap-x-2 rounded-sm text-xs text-muted-foreground underline-offset-4 hover:underline active:bg-pressed pointer-coarse:min-h-11"
				>
					<span>{formatSynced(connection.lastSyncedAt, bank.now)}</span>
					{#if feeders.length > 1}
						<span class="wrap-anywhere">{connection.name}</span>
					{/if}
					{#if attention !== null}
						<span id="account-sync-{connection._id}" class="font-medium text-warning">
							{attention}
						</span>
					{/if}
				</a>
			{/each}
		</div>
	{/if}
{/snippet}

{#if account}
	{#key account._id}
		<TransactionTable accountId={account._id}>
			{#snippet header(actions, compact)}
				<header class="flex flex-wrap items-center gap-x-3">
					<div class="flex w-full min-w-0 items-center gap-x-3 sm:w-auto">
						<RegisterHeading {account} />
						<p class="ml-auto shrink-0 sm:ml-3">
							<span class="sr-only">Balance</span>
							<span
								data-testid="account-balance"
								class={[
									'text-lg font-bold sm:text-xl',
									account.kind === 'cash' && account.balance < 0 && 'text-destructive'
								]}
							>
								{formatCents(account.balance)}
							</span>
						</p>
						<DropdownMenu.Root>
							<DropdownMenu.Trigger>
								{#snippet child({ props })}
									<Button
										bind:ref={actionsButton}
										variant="ghost"
										size="icon-lg"
										aria-label="{account.name} actions"
										data-register-actions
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
								{#if compact}
									<DropdownMenu.Item onSelect={() => reconcileDialog?.open()}>
										Reconcile
									</DropdownMenu.Item>
								{/if}
								{@render actions()}
								<DropdownMenu.Separator />
								<DropdownMenu.Item onSelect={() => renameDialog?.open()}>Rename</DropdownMenu.Item>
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
					<div class="flex min-w-0 flex-wrap items-center gap-x-3">
						{@render syncStatus()}
						<p
							data-testid="last-reconciled"
							class={['text-xs text-muted-foreground', !account.lastReconciledOn && 'sr-only']}
						>
							{#if account.lastReconciledOn}
								Reconciled <time datetime={account.lastReconciledOn}>
									{formatDate(account.lastReconciledOn)}
								</time>
							{:else}
								Not reconciled yet
							{/if}
						</p>
					</div>
					<div class="ml-auto hidden sm:block">
						<Button variant="outline" onclick={() => reconcileDialog?.open()}>Reconcile</Button>
					</div>
				</header>
			{/snippet}
		</TransactionTable>
	{/key}
	<div
		class={noticeText === '' && moveError === ''
			? 'sr-only'
			: 'fixed inset-x-4 bottom-clear z-50 mx-auto flex max-w-md items-center gap-3 rounded-md border bg-popover py-2 pr-2 pl-4 text-sm shadow-lg'}
	>
		<div class="min-w-0 flex-1">
			<p role="status">{noticeText}</p>
			<p role="alert" class="text-destructive">{moveError}</p>
		</div>
		{#if noticeText !== '' && notice?.ignored}
			<Button variant="outline" size="sm" href={resolve('/bank')}>Bank</Button>
		{/if}
		{#if noticeText !== '' || moveError !== ''}
			<Button variant="ghost" size="sm" onclick={dismiss}>Dismiss</Button>
		{/if}
	</div>
	<RenameAccountDialog
		bind:this={renameDialog}
		accountId={account._id}
		currentName={account.name}
	/>
	<ReconcileDialog bind:this={reconcileDialog} {account} {onReconciled} />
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
