<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import InfoIcon from '@lucide/svelte/icons/info';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import LandmarkIcon from '@lucide/svelte/icons/landmark';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import { tick } from 'svelte';

	import { resolve } from '$app/paths';
	import type { Id } from '$convex/_generated/dataModel';
	import {
		feedNeedsYou,
		getBankConnections,
		type BankConnection,
		type Feed,
		type HeldAccount,
		type Report
	} from '$lib/bankConnections.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { Button } from '$lib/components/ui/button';
	import * as Collapsible from '$lib/components/ui/collapsible';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { formatAgo } from '$lib/domain/freshness';
	import { mainRegion } from '$lib/focusReturn';

	import { labelOf, rowsOf } from './held';

	let {
		connection,
		onsetup,
		oncheck,
		onremoved
	}: {
		connection: BankConnection;
		onsetup: (account: HeldAccount) => void;
		oncheck: (accountId: Id<'accounts'>) => void;
		onremoved: (connectionId: Id<'bankConnections'>, report: string) => void;
	} = $props();

	const bank = getBankConnections();
	const syncing = $derived(bank.syncing.has(connection._id));
	const reconnecting = $derived(bank.linking === connection._id);
	let generation = 0;
	let running: 'Syncing…' | 'Reconnecting…' | null = $state(null);
	let result: Report | null = $state(null);
	let missed: string[] = $state([]);
	let detailsOpen = $state(false);

	async function run(
		operation: string,
		shownWhileRunning: typeof running,
		work: () => Promise<Report | null>
	): Promise<boolean> {
		const mine = ++generation;
		missed = [];
		detailsOpen = false;
		running = shownWhileRunning;
		result = null;
		const report = await work();
		if (mine === generation) {
			running = null;
			result = report;
			return true;
		}
		const failure = report?.failed ? `${operation} failed: ${report.text}` : null;
		if (failure !== null && !missed.includes(failure)) missed.push(failure);
		return false;
	}

	const withoutCode = (message: string) => message.replace(/ \([A-Z_]+\)(?=\.?$)/, '');

	const exactTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

	const problems = $derived.by((): { tone: 'warn' | 'bad'; text: string }[] => {
		const late = missed.map((text) => ({ tone: 'bad' as const, text }));
		if (!connection.bankLogin) {
			return [
				{
					tone: 'warn',
					text: 'A sample connection with no bank login, so it can’t sync or reconnect.'
				},
				...late
			];
		}
		const found: { tone: 'warn' | 'bad'; text: string }[] = [];
		const failedAt =
			connection.lastError === null ? null : exactTime.format(connection.lastError.at);
		if (connection.status === 'needsAttention') {
			found.push({
				tone: 'bad',
				text:
					failedAt === null
						? 'Needs you to reconnect before it can sync again.'
						: `Needs you to reconnect before it can sync again. The bank stopped its sync at ${failedAt}.`
			});
		} else if (connection.lastError !== null) {
			found.push({
				tone: 'bad',
				text: `The sync at ${String(failedAt)} failed: ${withoutCode(connection.lastError.message)}`
			});
		}
		if (connection.consentEndsAt !== null) {
			found.push({
				tone: 'warn',
				text: `Consent at the bank ends ${day.format(connection.consentEndsAt)}.`
			});
		}
		if (connection.overdue) {
			found.push({ tone: 'warn', text: 'Sync overdue.' });
		}
		return [...found, ...late];
	});
	const feedsNeedYou = $derived(connection.feeds.some(feedNeedsYou));
	const synced = $derived(
		connection.lastSyncedAt === null
			? 'Never synced.'
			: `Last successful sync ${formatAgo(connection.lastSyncedAt, bank.now)}.`
	);
	const shown = $derived.by(() => {
		if (running !== null || result !== null) return running;
		if (syncing) return 'Syncing…';
		return reconnecting ? 'Reconnecting…' : null;
	});
	const aside = $derived.by(() => (result?.failed ? synced : undefined));
	const reconnectBlocked = $derived(!connection.bankLogin || bank.linking !== null || syncing);
	const paused = $derived(connection.bankLogin && connection.status === 'needsAttention');
	const syncBlocked = $derived(!connection.bankLogin || paused || syncing || reconnecting);
	const syncReason = $derived(
		!connection.bankLogin || paused ? `problems-${connection._id}` : undefined
	);
	const reconnectFirst = $derived(
		connection.status === 'needsAttention' || connection.consentEndsAt !== null
	);
	const reconnectInMenu = $derived(!reconnectFirst && connection.bankLogin);
	const renew = $derived(!paused && connection.consentEndsAt !== null);
	const reconnectLabel = $derived(renew ? 'Renew consent' : 'Reconnect');
	const reconnectReason = $derived(connection.bankLogin ? undefined : `problems-${connection._id}`);

	const held = $derived(bank.heldFrom(connection._id));
	const nothingNeedsYou = $derived(problems.length === 0 && !feedsNeedYou && held.length === 0);

	let confirmRemove = $state(false);
	let removing = $state(false);
	let restoring = $state<Id<'connectionAccounts'> | null>(null);
	let menuButton: HTMLButtonElement | null = $state(null);
	let menuOpen = $state(false);

	async function stopSyncing(feed: Feed) {
		await run('Stop syncing', null, () => bank.stopSyncing(feed));
	}

	async function restore(connectionAccountId: Id<'connectionAccounts'>) {
		if (restoring !== null) return;
		restoring = connectionAccountId;
		const owned = await run('Bring back', null, () => bank.restore(connectionAccountId));
		restoring = null;
		if (!owned || result?.failed !== false) return;
		await tick();
		document.querySelector<HTMLElement>(`[data-setup="${connectionAccountId}"]`)?.focus();
	}

	async function remove() {
		if (removing) return;
		removing = true;
		let removed = null as Report | null;
		await run('Remove connection', null, async () => {
			const report = await bank.remove(connection._id);
			if (report.failed) return report;
			removed = report;
			return null;
		});
		removing = false;
		confirmRemove = false;
		if (removed !== null) onremoved(connection._id, `${connection.name}: ${removed.text}`);
	}

	async function sync() {
		if (paused && !reconnecting) {
			const refusal = {
				failed: true,
				text: 'Reconnect first. The bank paused syncing until you do.'
			};
			await run('Sync now', null, () => Promise.resolve(refusal));
			return;
		}
		if (syncBlocked) return;
		await run('Sync now', 'Syncing…', () => bank.sync(connection._id));
	}

	async function reconnect() {
		if (reconnectBlocked) return;
		await run(reconnectLabel, 'Reconnecting…', () => bank.reconnect(connection._id));
	}
</script>

<article
	aria-labelledby="connection-{connection._id}"
	tabindex="-1"
	class="scroll-mt-4 rounded-lg border bg-card outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
>
	<div class="flex flex-col gap-3 p-4 sm:p-5">
		<div class="flex min-w-0 items-center gap-3">
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
			>
				<LandmarkIcon aria-hidden="true" class="size-5" />
			</span>
			<h3 id="connection-{connection._id}" class="min-w-0 flex-1 text-lg font-bold break-words">
				{connection.name}
			</h3>
			<DropdownMenu.Root bind:open={menuOpen}>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<Button
							bind:ref={menuButton}
							variant="ghost"
							size="icon"
							aria-label="{connection.name} actions"
							{...props}
						>
							<EllipsisIcon aria-hidden="true" />
						</Button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="end">
					{#if reconnectInMenu}
						<DropdownMenu.Item
							disabled={menuOpen && reconnectBlocked}
							onSelect={() => void reconnect()}
						>
							Reconnect
						</DropdownMenu.Item>
					{/if}
					{#each connection.feeds as feed (feed.connectionAccountId)}
						<DropdownMenu.Item onSelect={() => void stopSyncing(feed)}>
							Stop syncing {labelOf({ name: feed.bankName, mask: feed.mask })}
						</DropdownMenu.Item>
					{/each}
					{#if connection.feeds.length > 0 || reconnectInMenu}
						<DropdownMenu.Separator />
					{/if}
					<DropdownMenu.Item variant="destructive" onSelect={() => (confirmRemove = true)}>
						Remove connection…
					</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		</div>
		<div class="flex flex-col gap-1 sm:pl-13">
			{#if connection.feeds.length > 0}
				<ul aria-label="Where {connection.name} goes" class="flex flex-col gap-2">
					{#each connection.feeds as feed (feed.connectionAccountId)}
						<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
							<div class="flex min-w-0 flex-1 basis-48 flex-col text-sm">
								<span class="break-words text-muted-foreground">
									<a
										href={resolve('/(app)/transactions/[accountId]', { accountId: feed.accountId })}
										class="inline-flex min-h-11 max-w-full min-w-11 items-center font-medium wrap-anywhere text-foreground underline underline-offset-4 hover:no-underline sm:min-h-6 pointer-coarse:min-h-11"
									>
										{feed.name}
									</a>
									from {labelOf({ name: feed.bankName, mask: feed.mask })}
								</span>
								{#if !feed.startingBalanceConfirmed}
									<span class="flex items-start gap-1.5 font-medium text-warning">
										<CircleAlertIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
										<span class="min-w-0">Starting balance not confirmed</span>
									</span>
								{/if}
								{#if feed.historyIn !== null}
									<span
										class={[
											'flex items-start gap-1.5',
											feed.startingBalanceConfirmed
												? 'text-muted-foreground'
												: 'font-medium text-warning'
										]}
									>
										{#if feed.startingBalanceConfirmed}
											<InfoIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
										{:else}
											<CircleAlertIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
										{/if}
										<span class="min-w-0 break-words">
											Earlier Transactions are still in
											<a
												href={resolve('/(app)/transactions/[accountId]', {
													accountId: feed.historyIn.accountId
												})}
												class={[
													'inline-flex min-h-11 max-w-full min-w-11 items-center wrap-anywhere underline underline-offset-4 hover:no-underline sm:min-h-6 pointer-coarse:min-h-11',
													feed.startingBalanceConfirmed && 'font-medium text-foreground'
												]}
											>
												{feed.historyIn.name}
											</a>.
										</span>
									</span>
								{/if}
							</div>
							{#if !feed.startingBalanceConfirmed}
								<Button
									variant="outline"
									size="sm"
									data-check={feed.connectionAccountId}
									aria-label="Check {feed.name}'s starting balance"
									onclick={() => {
										oncheck(feed.accountId);
									}}
								>
									Check balance
								</Button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if problems.length > 0}
				<ul id="problems-{connection._id}" class="flex flex-col gap-1">
					{#each problems as problem (problem.text)}
						<li
							class={[
								'flex items-start gap-1.5 text-sm font-medium break-words',
								problem.tone === 'bad' ? 'text-destructive' : 'text-warning'
							]}
						>
							<CircleAlertIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
							<span class="min-w-0">{problem.text}</span>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
		<div
			class="flex flex-col gap-x-4 gap-y-3 sm:pl-13 xl:flex-row xl:items-start xl:justify-between"
		>
			<div class="min-w-0 xl:flex-1">
				<Collapsible.Root bind:open={detailsOpen}>
					<div class="min-h-18 min-w-0 sm:min-h-12 xl:min-h-14 xl:pt-2">
						<p
							class={[
								'flex min-w-0 items-start gap-1.5 text-sm break-words',
								shown === null && result?.failed ? 'text-destructive' : 'text-muted-foreground'
							]}
						>
							{#if shown !== null}
								<RefreshCwIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0 animate-spin" />
								<span class="min-w-0 wrap-anywhere">{shown}</span>
							{:else if result !== null}
								{#if result.failed}
									<TriangleAlertIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
								{:else if nothingNeedsYou}
									<CircleCheckIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0 text-funded" />
								{:else}
									<ClockIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
								{/if}
								<span class="min-w-0 wrap-anywhere">
									<span>{result.text}</span>
									{#if aside !== undefined}<span class="text-muted-foreground">{aside}</span>{/if}
									{#if result.detail !== undefined}<Collapsible.Trigger>
											{#snippet child({ props })}<Button variant="link" size="sm" {...props}>
													Details<ChevronDownIcon
														aria-hidden="true"
														class={['transition-transform', detailsOpen && 'rotate-180']}
													/>
												</Button>{/snippet}
										</Collapsible.Trigger>{/if}
								</span>
							{:else}
								{#if nothingNeedsYou}
									<CircleCheckIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0 text-funded" />
								{:else}
									<ClockIcon aria-hidden="true" class="mt-0.5 size-4 shrink-0" />
								{/if}
								<span class="min-w-0 wrap-anywhere">{synced}</span>
							{/if}
						</p>
					</div>
					{#if result?.detail !== undefined}
						<Collapsible.Content>
							<p class="pt-1 pl-5.5 text-sm break-words text-muted-foreground">{result.detail}</p>
						</Collapsible.Content>
					{/if}
				</Collapsible.Root>
			</div>
			<span role="status" class="sr-only">
				{[result?.text, result?.detail].filter(Boolean).join(' ')}
			</span>
			<div class="flex flex-wrap gap-2">
				{#if !reconnectInMenu}
					<div class="grid flex-1 sm:w-36 sm:flex-none">
						<Button
							variant={reconnectFirst && connection.bankLogin ? 'default' : 'outline'}
							aria-disabled={reconnectBlocked}
							aria-describedby={reconnectReason}
							onclick={reconnect}
						>
							{reconnecting ? 'Reconnecting…' : reconnectLabel}
						</Button>
					</div>
				{/if}
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
				<div
					class="grid flex-1 sm:w-36 sm:flex-none"
					onclick={(event) => {
						if (event.target === event.currentTarget) void sync();
					}}
				>
					<Button
						variant={reconnectFirst || !connection.bankLogin ? 'outline' : 'default'}
						aria-disabled={syncBlocked}
						aria-describedby={syncReason}
						onclick={sync}
					>
						<RefreshCwIcon aria-hidden="true" class={syncing ? 'animate-spin' : ''} />
						{syncing ? 'Syncing…' : 'Sync now'}
					</Button>
				</div>
			</div>
		</div>
	</div>
	{#if held.length > 0}
		<section
			aria-labelledby="held-{connection._id}"
			class="flex flex-col gap-1 border-t px-4 pt-3 pb-4 sm:px-5"
		>
			<h4 id="held-{connection._id}" class="font-bold">New bank Accounts</h4>
			<ul class="flex flex-col divide-y">
				{#each held as account (account._id)}
					<li class="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
						<div class="flex min-w-0 flex-1 basis-48 flex-col">
							<span class="font-bold break-words">{account.name ?? 'An unnamed bank Account'}</span>
							{#if account.mask !== null}
								<span class="text-sm text-muted-foreground">Ending {account.mask}</span>
							{/if}
							<span class="text-sm text-muted-foreground">
								{rowsOf(account)}
							</span>
						</div>
						<div class="grid min-w-24">
							<Button
								variant="outline"
								data-setup={account._id}
								aria-label="Set up {labelOf(account)}"
								onclick={() => {
									onsetup(account);
								}}
							>
								Set up
							</Button>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
	{#if connection.ignored.length > 0}
		<section
			aria-labelledby="ignored-{connection._id}"
			class="flex flex-col gap-1 border-t px-4 pt-3 pb-4 sm:px-5"
		>
			<details class="group">
				<summary
					class="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium"
				>
					<span id="ignored-{connection._id}">Ignored bank Accounts</span>
					<span class="ml-auto tabular-nums">{connection.ignored.length}</span>
					<ChevronDownIcon
						aria-hidden="true"
						class="size-4 transition-transform group-open:rotate-180"
					/>
				</summary>
				<ul class="flex flex-col divide-y">
					{#each connection.ignored as ignored (ignored.connectionAccountId)}
						{@const name = ignored.name ?? 'An unnamed bank Account'}
						<li class="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
							<div class="flex min-w-0 flex-1 basis-48 flex-col">
								<span class="font-bold break-words">{name}</span>
								{#if ignored.mask !== null}
									<span class="text-sm text-muted-foreground">Ending {ignored.mask}</span>
								{/if}
							</div>
							<div class="grid min-w-32">
								<Button
									variant="outline"
									aria-label="Bring back {name}{ignored.mask === null
										? ''
										: ` ending ${ignored.mask}`}"
									aria-disabled={restoring !== null}
									onclick={() => void restore(ignored.connectionAccountId)}
								>
									{restoring === ignored.connectionAccountId ? 'Bringing back…' : 'Bring back'}
								</Button>
							</div>
						</li>
					{/each}
				</ul>
			</details>
		</section>
	{/if}
</article>

<AlertDialog.Root bind:open={confirmRemove}>
	<AlertDialog.Content returnFocus={{ continuation: () => menuButton, fallback: mainRegion }}>
		<AlertDialog.Header>
			<AlertDialog.Title>Remove {connection.name}?</AlertDialog.Title>
			<AlertDialog.Description>
				Syncing stops and transactions waiting for setup are deleted. Imported ones stay.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep it</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" disabled={removing} onclick={remove}>
				{removing ? 'Removing…' : 'Remove connection'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
