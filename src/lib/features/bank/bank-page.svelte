<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { onMount, tick } from 'svelte';

	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { formatBankChangeCount } from '$lib/features/transactions/domain/bankChanges';
	import { getShellQueries } from '$lib/features/shell';
	import type { Id } from '$convex/_generated/dataModel';
	import { getAccounts, type Account, StartingBalanceDialog } from '$lib/features/accounts';
	import { CutoverDate } from '$lib/features/cutover';
	import { Button } from '$lib/components/ui/button';
	import { mainRegion, type FocusReturn } from '$lib/shared/focusReturn';

	import {
		feedNeedsYou,
		getBankConnections,
		type BankConnection,
		type HeldAccount
	} from './bankConnections.svelte';
	import ConnectionCard from './connection-card.svelte';
	import HeldAccountDialog from './held-account-dialog.svelte';

	const accounts = getAccounts();
	const bank = getBankConnections();
	const { settings, bankChangeCount } = getShellQueries();
	let heldDialog: { open: (account: HeldAccount) => void } | undefined = $state();
	let startingBalance: { open: (account: Account) => void } | undefined = $state();
	let result = $state('');
	let next: { to: 'categorize' | 'history'; accountId: Id<'accounts'>; name: string } | null =
		$state(null);
	let connectButton: HTMLButtonElement | null = $state(null);
	let nextLink: HTMLAnchorElement | null = $state(null);
	let settingUp: {
		connectionId: Id<'bankConnections'>;
		connectionAccountId: Id<'connectionAccounts'>;
	} | null = null;
	let landed = false;
	const order: Id<'bankConnections'>[] = [];
	const cutoverUnsetOnArrival = settings.data?.cutoverDate === null;

	const ready = $derived(bank.loaded);
	const blocker = $derived.by(() => {
		if (bank.service?.available === false) return 'unavailable';
		if (settings.data?.cutoverDate === null) return 'cutover';
		return null;
	});
	const connecting = $derived(bank.linking === 'connecting');
	const connectBlocked = $derived(bank.linking !== null);

	function urgency(connection: BankConnection) {
		if (connection.status === 'needsAttention' || connection.lastError !== null) return 0;
		if (connection.consentEndsAt !== null || connection.overdue) return 1;
		if (bank.heldFrom(connection._id).length > 0) return 2;
		if (connection.feeds.some(feedNeedsYou)) return 2;
		if (!connection.bankLogin) return 3;
		return 4;
	}

	function inOrderOfArrival(all: readonly BankConnection[]) {
		const arrived = all
			.filter((connection) => !order.includes(connection._id))
			.sort((a, b) => urgency(a) - urgency(b))
			.map((connection) => connection._id);
		order.push(...arrived);
		return all.toSorted((a, b) => order.indexOf(a._id) - order.indexOf(b._id));
	}

	const connections = $derived(bank.loaded ? inOrderOfArrival(bank.all) : bank.all);

	let shownHash = '';
	async function showLinkedConnection() {
		const { hash } = page.url;
		if (hash === shownHash) return;
		shownHash = hash;
		if (!hash.startsWith('#connection-')) return;
		await tick();
		if (page.url.hash !== hash) return;
		const target = document.getElementById(hash.slice(1))?.closest('article') ?? connectButton;
		target?.scrollIntoView({ block: 'start' });
		target?.focus({ preventScroll: true });
	}

	onMount(() => void showLinkedConnection());
	afterNavigate(() => void showLinkedConnection());

	async function removed(connectionId: Id<'bankConnections'>, report: string) {
		const at = connections.findIndex((connection) => connection._id === connectionId);
		const following = connections[at + 1] ?? connections[at - 1];
		next = null;
		result = report;
		await tick();
		const card =
			following === undefined
				? null
				: document.getElementById(`connection-${following._id}`)?.closest('article');
		if (card) card.focus();
		else connectButton?.focus();
	}

	async function connect() {
		if (!ready || blocker !== null || connectBlocked) return;
		result = '';
		next = null;
		result = (await bank.connect()) ?? '';
	}

	function setUp(account: HeldAccount) {
		settingUp = { connectionId: account.connectionId, connectionAccountId: account._id };
		landed = false;
		heldDialog?.open(account);
	}

	function check(accountId: Id<'accounts'>) {
		const account = accounts.find(accountId);
		if (account === undefined) return;
		settingUp = null;
		landed = false;
		startingBalance?.open(account);
	}

	const afterSetup: FocusReturn = {
		opener: (opened) => (landed || settingUp !== null ? null : opened),
		continuation: () => {
			if (landed) return nextLink;
			if (settingUp === null) return undefined;
			const { connectionId, connectionAccountId } = settingUp;
			const card = document.getElementById(`connection-${connectionId}`)?.closest('article');
			if (!card) return connectButton;
			const setup = card.querySelector<HTMLElement>(`[data-setup="${connectionAccountId}"]`);
			const check = card.querySelector<HTMLElement>(`[data-check="${connectionAccountId}"]`);
			return setup ?? check ?? card;
		},
		fallback: mainRegion
	};

	function confirmed(account: { _id: Id<'accounts'>; name: string }) {
		const history = bank.all
			.flatMap((connection) => connection.feeds)
			.find((feed) => feed.accountId === account._id && feed.historyIn !== null)?.historyIn;
		if (history) {
			result = `${account.name}'s starting balance is confirmed. Its bank Account's earlier Transactions are still in ${history.name}.`;
			next = { to: 'history', accountId: history.accountId, name: history.name };
		} else {
			result = `${account.name}'s starting balance is confirmed.`;
			next = { to: 'categorize', accountId: account._id, name: account.name };
		}
		landed = true;
	}
</script>

<svelte:window onhashchange={() => void showLinkedConnection()} />

<svelte:head>
	<title>Bank · Budge</title>
</svelte:head>

<div class="flex max-w-4xl flex-col gap-6">
	<header class="flex flex-wrap items-start justify-between gap-4">
		<h1 class="text-2xl font-bold tracking-tight">Bank</h1>
		<div class="grid min-w-44">
			<Button
				bind:ref={connectButton}
				aria-disabled={!ready || blocker !== null || connectBlocked}
				aria-describedby={blocker === null ? undefined : 'bank-blocker'}
				onclick={connect}
			>
				<PlusIcon aria-hidden="true" />
				{connecting ? 'Connecting…' : 'Connect a bank'}
			</Button>
		</div>
	</header>

	{#if bank.failed}
		<p role="alert" class="text-destructive">
			Budge couldn't load your banks. Try reloading the page.
		</p>
	{:else if !ready}
		<p role="status" class="text-muted-foreground">Loading…</p>
	{:else}
		{#if blocker === 'unavailable'}
			<p id="bank-blocker" class="rounded-lg bg-warning-tint p-4">
				Bank sync needs Plaid credentials. Import a bank file from an Account.
			</p>
		{:else if blocker === 'cutover'}
			<p id="bank-blocker" class="rounded-lg bg-warning-tint p-4">
				Set the cutover date below before connecting a bank.
			</p>
		{:else if bank.service?.environment === 'sandbox'}
			<p class="rounded-lg bg-muted p-4">
				Plaid sandbox login <kbd class="font-bold">user_good</kbd> with password
				<kbd class="font-bold">pass_good</kbd>.
			</p>
		{/if}

		{#if cutoverUnsetOnArrival}
			<div class="max-w-2xl rounded-lg border bg-card p-5 sm:p-6">
				<CutoverDate />
			</div>
		{/if}

		{#if bank.all.length > 0}
			<section aria-labelledby="connections-heading" class="flex flex-col gap-3">
				<div class="flex flex-wrap items-center justify-between gap-x-4">
					<h2 id="connections-heading" class="text-lg font-bold">Connections</h2>
					{#if bankChangeCount.data?.count}
						<a
							href="{resolve('/transactions')}?status=bank-changes"
							class="inline-flex min-h-11 items-center font-medium underline underline-offset-4 hover:no-underline"
						>
							Review {formatBankChangeCount(bankChangeCount.data)}
						</a>
					{/if}
				</div>
				<ul aria-label="Bank Connections" class="flex flex-col gap-4">
					{#each connections as connection (connection._id)}
						<li>
							<ConnectionCard
								{connection}
								onsetup={setUp}
								oncheck={check}
								onremoved={(connectionId: Id<'bankConnections'>, report: string) => {
									void removed(connectionId, report);
								}}
							/>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</div>

<div
	class={result === ''
		? 'sr-only'
		: 'fixed inset-x-4 bottom-20 z-50 mx-auto flex max-w-md items-center gap-3 rounded-md border bg-popover py-2 pr-2 pl-4 text-sm shadow-lg lg:bottom-6'}
>
	<p role="status" class="min-w-0 flex-1">
		{result}
		{#if result !== '' && next?.to === 'categorize'}
			<a
				bind:this={nextLink}
				href="{resolve('/transactions')}?account={next.accountId}&category=uncategorized"
				class="inline-flex min-h-11 items-center font-medium wrap-anywhere underline underline-offset-4 hover:no-underline"
			>
				Categorize its Transactions
			</a>
		{:else if result !== '' && next?.to === 'history'}
			<a
				bind:this={nextLink}
				href={resolve('/(app)/transactions/[accountId]', { accountId: next.accountId })}
				class="inline-flex min-h-11 items-center font-medium wrap-anywhere underline underline-offset-4 hover:no-underline"
			>
				Open {next.name}
			</a>
		{/if}
	</p>
	{#if result !== ''}
		<Button
			variant="ghost"
			size="sm"
			onclick={() => {
				result = '';
				next = null;
				connectButton?.focus();
			}}
		>
			Dismiss
		</Button>
	{/if}
</div>

<HeldAccountDialog bind:this={heldDialog} onconfirmed={confirmed} returnFocus={afterSetup} />

<StartingBalanceDialog
	bind:this={startingBalance}
	onconfirmed={confirmed}
	returnFocus={afterSetup}
/>
