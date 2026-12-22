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
	import { errorLabel } from '$lib/shared/errorLabel';
	import type { Fact } from '$lib/shared/facts';
	import Facts from '$lib/shared/facts.svelte';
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
	const amountName = $derived(owed ? 'Amount owed' : 'Starting balance');

	const step = new DialogSession<object, 'suggest' | 'confirm'>();
	const suggesting = $derived(step.pending('suggest'));
	const saving = $derived(step.pending('confirm'));
	let draft = $state<string>();
	let firstConfirmed: string | undefined;
	let field = $state<HTMLInputElement | null>(null);
	let synced = $state(true);
	let error = $state('');
	let invalid = $state('');
	let asked = $state<Extract<Suggestion, { kind: 'suggested' }> | null>(null);
	let lookup = $state<{ value: string; failed?: true }>({ value: 'Requesting…' });
	const estimate = $derived(asked === null ? '' : typed(shown(asked.startingBalance)));
	const kept = $derived.by(() => {
		if (firstConfirmed === undefined && confirmed && current.data != null)
			firstConfirmed = typed(shown(current.data));
		return firstConfirmed;
	});
	const balance = $derived(draft ?? kept ?? estimate);
	const imported = $derived(asked?.imported ?? evidence.data?.imported);
	const source = $derived(asked?.source ?? evidence.data?.source);
	const evidenceState = $derived(evidence.error ? 'Unavailable' : 'Loading…');
	const sourceState = $derived(source === null ? 'Unknown' : evidenceState);
	const basis = $derived.by((): Fact[] => {
		const range = imported === undefined ? undefined : dated(imported);
		return [
			{
				label: 'Bank Account',
				value: source ? labelOf({ name: source.bankName, mask: source.mask }) : sourceState,
				testId: 'bank-account'
			},
			...(source ? [{ label: 'Bank Connection', value: source.connectionName }] : []),
			{
				label: owed ? 'Bank amount owed' : 'Bank balance',
				value: asked === null ? lookup.value : formatCents(shown(asked.bankBalance)),
				testId: 'bank-balance'
			},
			{ label: 'Measured', value: 'Unknown' },
			{
				label: `Imported since ${since ?? 'cutover date'}`,
				value: imported === undefined ? evidenceState : transactions(imported.count),
				testId: 'imported-since'
			},
			...(range === undefined ? [] : [{ label: 'Imported dates', value: range }]),
			...(imported === undefined
				? []
				: [{ label: 'Imported net', value: formatCents(shown(imported.total)) }]),
			{ label: 'Completeness', value: 'Unknown' },
			...(asked === null
				? []
				: [{ label: 'Estimate', value: formatCents(shown(asked.startingBalance)) }])
		];
	});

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
		if (first === null || last === null) return undefined;
		return first === last ? formatDate(first) : `${formatDate(first)} → ${formatDate(last)}`;
	}

	async function suggest() {
		const accountId = account._id;
		asked = null;
		lookup = { value: 'Requesting…' };
		const answer = await step.run('suggest', () =>
			client.action(api.bank.functions.suggestStartingBalance, { accountId })
		);
		if (!answer.ok) {
			lookup = { value: errorLabel(answer.error, 'Bank balance lookup'), failed: true };
			return;
		}
		const outcome = answer.value;
		if (outcome.kind === 'suggested') {
			asked = outcome;
		} else if (outcome.kind === 'importing') {
			lookup = { value: 'Importing…' };
		} else if (outcome.kind === 'noBalance') {
			lookup = { value: 'Not reported' };
		} else {
			synced = false;
			lookup = { value: 'Unavailable' };
		}
	}

	async function confirm(event: SubmitEvent) {
		event.preventDefault();
		const cents = parseCents(balance);
		if (cents === undefined) {
			error = '';
			invalid = balance.trim() === '' ? `${amountName}: Required` : 'Invalid amount';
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
			error = errorLabel(saved.error, 'Save');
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
			{amountName} on {since ?? 'cutover date'}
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
				Current: Unavailable
			{:else if current.data === undefined}
				Current: Loading…
			{:else if current.data === null}
				Current: None
			{:else}
				Current:
				<span data-testid="current-starting-balance">{formatCents(shown(current.data))}</span>
				{owed ? 'owed' : ''}
			{/if}
		</p>
	</div>
	{#if fed}
		<p role="status" class="min-h-6 text-sm text-muted-foreground tabular-nums">
			{#if asked !== null}
				Estimate: {formatCents(shown(asked.startingBalance))}
			{:else if lookup.failed}
				{lookup.value}
			{:else}
				Bank balance: {lookup.value}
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
				Evidence
			</summary>
			<div class="px-3 pb-3"><Facts facts={basis} /></div>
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
