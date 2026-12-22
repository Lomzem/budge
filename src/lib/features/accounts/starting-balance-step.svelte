<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { useConvexClient, useQuery } from 'convex-svelte';
	import type { FunctionReturnType } from 'convex/server';
	import { onMount } from 'svelte';

	import { api } from '$convex/_generated/api';
	import type { Id } from '$convex/_generated/dataModel';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import SignedInput from '$lib/shared/signed-input.svelte';
	import { Label } from '$lib/components/ui/label';
	import { getBankConnections, labelOf } from '$lib/features/bank';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents, parseCents } from '$lib/shared/domain/money';
	import { getShellQueries } from '$lib/features/shell';

	type Evidence = FunctionReturnType<typeof api.bank.functions.startingBalanceEvidence>;
	type Imported = Evidence['imported'];
	type Suggestion = FunctionReturnType<typeof api.bank.functions.suggestStartingBalance>;

	let {
		account,
		skippable = false,
		onDone
	}: {
		account: { _id: Id<'accounts'>; kind: 'cash' | 'creditCard'; name: string };
		skippable?: boolean;
		onDone: (confirmed: boolean) => void;
	} = $props();

	const client = useConvexClient();
	const bank = getBankConnections();
	const current = useQuery(api.accounts.functions.startingBalance, () => ({
		accountId: account._id
	}));
	const evidence = useQuery(api.bank.functions.startingBalanceEvidence, () => ({
		accountId: account._id
	}));
	const { settings } = getShellQueries();
	const owed = $derived(account.kind === 'creditCard');
	const cutoverDate = $derived(settings.data?.cutoverDate ?? evidence.data?.since ?? null);
	const since = $derived(cutoverDate === null ? null : formatDate(cutoverDate));
	const feeds = $derived(
		bank.all.flatMap((connection) =>
			connection.feeds.filter((one) => one.accountId === account._id)
		)
	);
	const fed = $derived(feeds.length > 0);
	const confirmed = $derived(
		bank.loaded && current.data != null && feeds.every((one) => one.startingBalanceConfirmed)
	);
	const asks = $derived(
		`Enter ${owed ? 'what you owed' : 'the balance your bank showed'} on ${since ?? 'the cutover date'}.`
	);

	const step = new DialogSession<object, 'suggest' | 'confirm'>();
	const suggesting = $derived(step.pending('suggest'));
	const saving = $derived(step.pending('confirm'));
	let draft = $state<string>();
	let firstConfirmed: string | undefined;
	let field = $state<HTMLInputElement | null>(null);
	let synced = $state(true);
	let suggestion = $state('Asking the bank…');
	let error = $state('');
	let invalid = $state('');
	let asked = $state<Extract<Suggestion, { kind: 'suggested' }> | null>(null);
	let unasked = $state('Asking the bank…');
	const estimate = $derived(asked === null ? '' : typed(shown(asked.startingBalance)));
	const kept = $derived.by(() => {
		if (firstConfirmed === undefined && confirmed && current.data != null)
			firstConfirmed = typed(shown(current.data));
		return firstConfirmed;
	});
	const balance = $derived(draft ?? kept ?? estimate);
	const imported = $derived(asked?.imported ?? evidence.data?.imported);
	const source = $derived(asked?.source ?? evidence.data?.source);

	onMount(() => {
		step.open({});
		void suggest();
		return () => {
			step.dismiss();
		};
	});

	function typed(cents: number) {
		return `${cents < 0 ? '-' : ''}${(Math.abs(cents) / 100).toFixed(2)}`;
	}

	function shown(startingBalance: number) {
		return owed ? -startingBalance : startingBalance;
	}

	function transactions(count: number) {
		return count === 1 ? '1 Transaction' : `${count.toLocaleString()} Transactions`;
	}

	function dated({ first, last }: Imported) {
		if (first === null || last === null) return '';
		return first === last
			? `, dated ${formatDate(first)}`
			: `, dated ${formatDate(first)} to ${formatDate(last)}`;
	}

	async function suggest() {
		const accountId = account._id;
		suggestion = 'Asking the bank…';
		asked = null;
		unasked = 'Asking the bank…';
		const answer = await step.run('suggest', () =>
			client.action(api.bank.functions.suggestStartingBalance, { accountId })
		);
		if (!answer.ok) {
			const reason = answer.error?.message ?? "Budge couldn't ask the bank for a balance.";
			unasked = `Unknown. ${reason}`;
			suggestion = reason;
			return;
		}
		const outcome = answer.value;
		if (outcome.kind === 'suggested') {
			asked = outcome;
		} else if (outcome.kind === 'importing') {
			unasked = 'Not asked yet: Budge is still bringing in rows.';
			suggestion = 'Still importing. Suggest again in a moment.';
		} else if (outcome.kind === 'noBalance') {
			unasked = "Unknown. The bank didn't report one.";
			suggestion = "The bank didn't report a balance.";
		} else {
			synced = false;
			suggestion = 'No bank estimate available.';
			unasked = 'Unknown.';
		}
	}

	async function confirm(event: SubmitEvent) {
		event.preventDefault();
		const cents = parseCents(balance);
		if (cents === undefined) {
			error = '';
			invalid = balance.trim() === '' ? asks : 'Enter the balance as an amount, such as 1,250.00.';
			field?.focus();
			return;
		}
		const accountId = account._id;
		const startingBalance = owed ? -cents : cents;
		error = '';
		invalid = '';
		const saved = await step.run('confirm', () =>
			client.mutation(api.accounts.functions.setStartingBalance, { accountId, startingBalance })
		);
		if (!saved.ok) {
			error = saved.error?.message ?? "Budge couldn't save the starting balance. Try again.";
			return;
		}
		onDone(true);
	}
</script>

<Dialog.Header>
	<Dialog.Title>Starting balance for {account.name}</Dialog.Title>
</Dialog.Header>
<form class="flex flex-col gap-4" onsubmit={confirm}>
	<div class="flex flex-col gap-2">
		<Label for="starting-balance">
			{owed
				? `Amount owed on ${since ?? 'the cutover date'}`
				: `Starting balance on ${since ?? 'the cutover date'}`}
		</Label>
		<SignedInput
			id="starting-balance"
			bind:ref={field}
			bind:value={() => balance, (value: string) => (draft = value)}
			autocomplete="off"
			aria-invalid={invalid === '' ? undefined : true}
			aria-describedby={invalid === '' ? undefined : 'starting-balance-error'}
		/>
		<p id="starting-balance-error" role="alert" class="text-sm text-destructive empty:hidden">
			{invalid}
		</p>
		<p class="text-sm text-muted-foreground tabular-nums" aria-live="polite">
			{#if current.error}
				Saved balance unavailable
			{:else if current.data === undefined}
				Loading saved balance…
			{:else if current.data === null}
				No saved balance
			{:else}
				<span data-testid="current-starting-balance">
					Now {formatCents(shown(current.data))}{owed ? ' owed' : ''}
				</span>
			{/if}
		</p>
	</div>
	{#if fed}
		<p role="status" class="min-h-12 text-sm text-muted-foreground sm:min-h-6">
			{#if asked === null}
				{suggestion}
			{:else if draft !== undefined}
				Estimate {estimate} (entry kept)
			{:else if kept !== undefined}
				Estimate {estimate} (confirmed balance kept)
			{:else}
				Check the estimate before confirming
			{/if}
		</p>
		<details class="group rounded-md bg-muted text-sm">
			<summary
				class="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md px-3 font-bold [&::-webkit-details-marker]:hidden"
			>
				<ChevronRightIcon
					aria-hidden="true"
					class="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
				/>
				What it’s based on
			</summary>
			<div class="flex flex-col gap-3 px-3 pb-3">
				<dl class="flex flex-col gap-2">
					<div>
						<dt class="text-muted-foreground">Bank Account</dt>
						<dd data-testid="bank-account">
							{#if source === undefined && evidence.error}
								Unavailable.
							{:else if source === undefined}
								Loading…
							{:else if source === null}
								Unknown.
							{:else}
								{labelOf({ name: source.bankName, mask: source.mask })} at {source.connectionName}
							{/if}
						</dd>
					</div>
					<div>
						<dt class="text-muted-foreground">
							{owed ? 'Owed now, says the bank' : 'Balance now, says the bank'}
						</dt>
						<dd class="tabular-nums" data-testid="bank-balance">
							{asked === null ? unasked : formatCents(shown(asked.bankBalance))}
						</dd>
					</div>
					<div>
						<dt class="text-muted-foreground">When the bank measured it</dt>
						<dd>Unknown. Not available to Budge.</dd>
					</div>
					<div>
						<dt class="text-muted-foreground">Imported since {since ?? 'the cutover date'}</dt>
						<dd data-testid="imported-since">
							{#if imported === undefined && evidence.error}
								Unavailable.
							{:else if imported === undefined}
								Counting…
							{:else}
								{imported.count === 0
									? 'None'
									: `${transactions(imported.count)}${dated(imported)}`}
							{/if}
						</dd>
					</div>
					{#if imported !== undefined && imported.count > 0}
						<div>
							<dt class="text-muted-foreground">
								{owed ? 'Their net change in what you owe' : 'Their net amount'}
							</dt>
							<dd class="tabular-nums">{formatCents(shown(imported.total))}</dd>
						</div>
					{/if}
					<div>
						<dt class="text-muted-foreground">
							Every Transaction since {since ?? 'the cutover date'} arrived?
						</dt>
						<dd>Unknown. The bank doesn't say whether its history is complete.</dd>
					</div>
				</dl>
				{#if since !== null}
					<p>Check your bank statement for the balance at the start of {since}.</p>
				{/if}
			</div>
		</details>
	{/if}
	<Dialog.Footer {error}>
		{#if fed && synced}
			<Button variant="outline" type="button" disabled={suggesting} onclick={suggest}>
				Suggest again
			</Button>
		{/if}
		<Button
			variant="outline"
			type="button"
			onclick={() => {
				onDone(false);
			}}
		>
			{skippable ? 'Skip' : 'Cancel'}
		</Button>
		<Button type="submit" disabled={saving}>Confirm</Button>
	</Dialog.Footer>
</form>
