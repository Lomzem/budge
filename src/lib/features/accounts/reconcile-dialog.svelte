<script lang="ts">
	import { useMutation, useQuery } from 'convex-svelte';
	import { tick } from 'svelte';

	import { api } from '$convex/_generated/api';
	import type { Account } from './accounts.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import SignedInput from '$lib/shared/signed-input.svelte';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import { localToday } from '$lib/shared/domain/date';
	import { formatCents, parseCents } from '$lib/shared/domain/money';
	import {
		formatUnapprovedCount,
		UNAPPROVED_COUNT_LIMIT
	} from '$lib/features/transactions/domain/unapproved';
	import { readPublicError } from '$lib/shared/domain/errors';
	import { mainRegion } from '$lib/shared/focusReturn';

	let {
		open = $bindable(false),
		account,
		onReconciled
	}: {
		open?: boolean;
		account: Account;

		onReconciled: (adjustment: number) => void;
	} = $props();

	let retrying = $state(false);
	const cleared = useQuery(api.accounts.functions.clearedBalance, () =>
		open && !retrying ? { accountId: account._id } : 'skip'
	);
	const reconcile = useMutation(api.accounts.functions.reconcile);

	let balance = $state('');
	let date = $state('');
	let error = $state('');
	const dialog = new DialogSession();

	const isCard = $derived(account.kind === 'creditCard');
	const entered = $derived(balance.trim() === '' ? undefined : parseCents(balance));

	const owed = (cents: number) => (isCard && cents !== 0 ? -cents : cents);
	const bankBalance = $derived(entered === undefined ? undefined : owed(entered));

	const clearedBalance = $derived(
		cleared.error || cleared.isStale ? undefined : cleared.data?.balance
	);
	const blocked = $derived(clearedBalance === undefined || dialog.pending('save'));
	const unapproved = $derived(cleared.data?.unapproved ?? { count: 0, complete: true });
	const clearedShown = $derived(clearedBalance === undefined ? undefined : owed(clearedBalance));
	const difference = $derived(
		bankBalance === undefined || clearedBalance === undefined
			? undefined
			: bankBalance - clearedBalance
	);
	const cardChange = $derived.by(() => {
		if (!isCard || clearedShown === undefined || entered === undefined || !difference) return;
		if (entered < 0 && clearedShown > 0)
			return `Card credit after adjustment: ${formatCents(-entered)}`;
		if (entered > 0 && clearedShown < 0)
			return `Card debt after adjustment: ${formatCents(entered)}`;
		const amount = formatCents(Math.abs(difference));
		if (entered < 0 || clearedShown < 0)
			return `Card credit ${difference > 0 ? 'increases' : 'decreases'} by ${amount}`;
		return `Card debt ${difference < 0 ? 'increases' : 'decreases'} by ${amount}`;
	});
	const unapprovedWarning = $derived.by(() => {
		if (!unapproved.complete)
			return `More than ${formatUnapprovedCount(UNAPPROVED_COUNT_LIMIT)} Unapproved Transactions. Review Cleared Transactions before locking.`;
		return unapproved.count === 1
			? '1 Unapproved Cleared Transaction will be locked.'
			: `${String(unapproved.count)} Unapproved Cleared Transactions will be locked.`;
	});
	const submitLabel = $derived(
		difference === undefined || difference === 0
			? 'Reconcile'
			: `Reconcile with ${formatCents(difference)} adjustment`
	);

	$effect(() => {
		if (open) {
			dialog.open({});
			balance = '';
			date = localToday();
			error = '';
		}
	});

	async function retry() {
		retrying = true;
		await tick();
		retrying = false;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (blocked) return;
		if (bankBalance === undefined) {
			error = 'Enter the balance as an amount, such as 1,250.00.';
			return;
		}
		await reconcileAt(bankBalance);
	}

	async function matchCleared() {
		if (clearedBalance !== undefined) await reconcileAt(clearedBalance);
	}

	async function reconcileAt(balance: number) {
		const expectedClearedBalance = clearedBalance;
		if (expectedClearedBalance === undefined || dialog.pending('save')) return;
		const reconciled = await dialog.run('save', () =>
			reconcile({ accountId: account._id, balance, date, expectedClearedBalance })
		);
		if (!reconciled.ok) {
			error = reconciled.error?.message ?? "Budge couldn't reconcile the Account. Try again.";
			return;
		}
		open = false;
		onReconciled(reconciled.value);
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		returnFocus={{ fallback: mainRegion }}
		onOpenAutoFocus={(event: Event) => {
			const touch = matchMedia('(pointer: coarse)').matches;
			const target = document.getElementById(touch ? 'reconcile-same' : 'reconcile-balance');
			if (!target) return;
			event.preventDefault();
			target.focus();
		}}
	>
		<Dialog.Header>
			<Dialog.Title>Reconcile {account.name}</Dialog.Title>
		</Dialog.Header>
		<form class="flex flex-col gap-4" onsubmit={submit}>
			{#if cleared.error}
				<div class="flex items-center justify-between gap-2">
					<p role="alert" class="text-sm text-destructive">
						{readPublicError(cleared.error)?.message ?? "Couldn't load the Cleared balance."}
					</p>
					<Button type="button" variant="outline" onclick={retry}>Retry</Button>
				</div>
			{:else}
				<dl class="flex flex-col gap-2 tabular-nums">
					<div class="flex items-baseline justify-between gap-3">
						<dt>{isCard ? 'Cleared amount owed' : 'Cleared balance'}</dt>
						<dd class="text-right font-medium" data-testid="cleared-balance">
							{clearedShown === undefined ? '…' : formatCents(clearedShown)}
						</dd>
					</div>
					{#if entered !== undefined}
						<div class="flex items-baseline justify-between gap-3">
							<dt>{isCard ? 'Bank amount owed' : 'Bank balance'}</dt>
							<dd class="text-right">{formatCents(entered)}</dd>
						</div>
					{/if}
					{#if difference !== undefined}
						<div class="flex items-baseline justify-between gap-3 border-t pt-2">
							<dt>Adjustment to Ready to Assign</dt>
							<dd class="text-right font-medium">{formatCents(difference)}</dd>
						</div>
					{/if}
				</dl>
				{#if cardChange}
					<p role="status" class="text-sm text-warning tabular-nums">
						{cardChange}
					</p>
				{/if}
				<Button
					id="reconcile-same"
					type="button"
					variant={balance.trim() === '' ? 'default' : 'outline'}
					aria-disabled={blocked}
					aria-describedby="reconcile-lock"
					aria-label="The bank shows the same: reconcile at {clearedShown === undefined
						? '…'
						: formatCents(clearedShown)}"
					onclick={matchCleared}
				>
					The bank shows the same
				</Button>
			{/if}
			<div class="flex flex-col gap-2">
				<Label for="reconcile-balance">
					{isCard ? 'Amount owed, per the bank' : 'Balance, per the bank'}
				</Label>
				<SignedInput
					id="reconcile-balance"
					bind:value={balance}
					placeholder="0.00"
					autocomplete="off"
					required
				/>
			</div>
			<div class="flex flex-col gap-2">
				<Label for="reconcile-date">Reconciliation date</Label>
				<Input id="reconcile-date" type="date" bind:value={date} required />
			</div>
			{#if unapproved.count > 0 || !unapproved.complete}
				<p class="text-sm text-warning">{unapprovedWarning}</p>
			{/if}
			<p id="reconcile-lock" class="text-sm font-medium">Locks all Cleared Transactions</p>
			<Dialog.Footer {error}>
				<Button
					type="submit"
					variant={balance.trim() === '' ? 'outline' : 'default'}
					aria-describedby="reconcile-lock"
					size="wrap"
					disabled={blocked}
				>
					{submitLabel}
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
