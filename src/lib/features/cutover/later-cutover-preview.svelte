<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { useQuery } from 'convex-svelte';
	import type { FunctionReturnType } from 'convex/server';

	import { resolve } from '$app/paths';
	import { api } from '$convex/_generated/api';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Label } from '$lib/components/ui/label';
	import * as Table from '$lib/components/ui/table';
	import { formatDate, formatMonth } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import { errorLabel, thrownErrorLabel } from '$lib/shared/errorLabel';
	import Facts from '$lib/shared/facts.svelte';

	type Preview = FunctionReturnType<typeof api.cutover.functions.previewLaterCutover>;
	type Folding = Extract<Preview, { kind: 'blocked' | 'ready' }>;
	type Account = Folding['accounts'][number];
	type Row = Account['transactions'][number];
	type MustResolve = Extract<Preview, { kind: 'blocked' }>['mustResolve'][number];
	type Caution = Folding['cautions'][number];

	let {
		from,
		to,
		today,
		error,
		moving,
		onmove,
		onconfirm,
		oncancel
	}: {
		from: string;
		to: string;
		today: string;
		error: string;
		moving: boolean;
		onmove: () => void;
		onconfirm: (fingerprint: string, unlockReconciled: boolean) => void;
		oncancel: () => void;
	} = $props();

	const preview = useQuery(api.cutover.functions.previewLaterCutover, () => ({
		cutoverDate: to,
		today
	}));
	const shown = $derived(preview.data);
	const newDate = $derived(formatDate(to));
	const needsUnlock = $derived(
		shown?.kind === 'ready' &&
			shown.accounts.some(
				(account) =>
					account.startingBalance?.cleared === 'reconciled' ||
					account.transactions.some((row) => row.cleared === 'reconciled')
			)
	);
	let unlocked = $state(false);

	const reconciledRows = $derived(
		shown?.kind === 'ready'
			? shown.accounts.reduce((sum, account) => sum + reconciledIn(account), 0)
			: 0
	);

	function transactions(count: number) {
		return `${String(count)} ${count === 1 ? 'Transaction' : 'Transactions'}`;
	}

	function balance(account: Pick<Account, 'kind'>, amount: number | null) {
		if (amount === null) return 'Blocked';
		if (account.kind !== 'creditCard') return formatCents(amount);
		return amount <= 0 ? `${formatCents(-amount)} owed` : `${formatCents(amount)} in credit`;
	}

	function reconciledIn(account: Account) {
		const startingBalance = account.startingBalance?.cleared === 'reconciled' ? 1 : 0;
		return (
			startingBalance + account.transactions.filter((row) => row.cleared === 'reconciled').length
		);
	}

	function unclearedDelta(account: Account) {
		return account.transactions
			.filter((row) => row.cleared === 'uncleared')
			.reduce((sum, row) => sum + row.amount, 0);
	}

	function currentOf(account: Account) {
		if (account.startingBalance === null) return 'None';
		const { amount, date } = account.startingBalance;
		return `${balance(account, amount)}, ${formatDate(date)}`;
	}

	function describe(row: Row) {
		if (row.transferAccountName !== null) return `Transfer: ${row.transferAccountName}`;
		return row.payeeName ?? 'No Payee';
	}

	function detailsOf(row: Row) {
		const details: string[] = [];
		if (row.split) details.push('Split');
		else if (row.categoryName !== null) details.push(row.categoryName);
		if (row.fromBank) details.push('Bank');
		if (row.cleared === 'reconciled') details.push('Reconciled');
		if (row.cleared === 'uncleared') details.push('Uncleared');
		return details.join(', ');
	}

	function reasonOf(item: MustResolve) {
		if (item.kind === 'startingBalanceLater') return `Starting Balance: ${formatDate(item.date)}`;
		const what = `${formatCents(item.amount)}, ${formatDate(item.date)}`;
		if (item.kind === 'bankChange')
			return `Bank change: ${[item.payeeName, what].filter(Boolean).join(', ')}`;
		if (item.otherDate === null) return `Transfer side missing: ${what}`;
		return `Transfer across dates: ${what} → ${item.otherAccountName ?? 'Account'}, ${formatDate(item.otherDate)}`;
	}

	function remappedFacts(cautions: readonly Caution[]) {
		return cautions
			.filter((caution) => caution.kind === 'remapped')
			.map((caution) => ({
				label: `Bank Account: ${caution.accountName} → ${caution.nowAccountName}`,
				value: `${transactions(caution.count)} (${formatCents(caution.total)}) folded in ${caution.accountName}`
			}));
	}

	function monthsText(months: readonly string[]) {
		return new Intl.ListFormat('en-US', { type: 'unit' }).format(
			months.map((month) => formatMonth(month))
		);
	}

	function budgetFacts({
		month,
		removedAssignments
	}: Extract<Preview, { kind: 'ready' }>['budget']) {
		const { count, total, months } = removedAssignments;
		if (count === 0) return [{ label: 'Removed assignments', value: formatCents(0) }];
		return [
			{ label: 'Removed assignments', value: `${formatCents(total)} (${monthsText(months)})` },
			{ label: `Carryover into ${formatMonth(month)}`, value: 'None' }
		];
	}
</script>

{#snippet nowOnPhone(amount: number)}
	<span class="block text-xs text-muted-foreground tabular-nums @lg:hidden">
		Now {formatCents(amount)}
	</span>
{/snippet}

{#snippet foldedTransactions(account: Account)}
	{#if account.transactions.length > 0}
		<details class="group rounded-md bg-muted">
			<summary
				class="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md px-3 font-bold [&::-webkit-details-marker]:hidden"
			>
				<ChevronRightIcon
					aria-hidden="true"
					class="size-4 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
				/>
				{account.name}: {transactions(account.transactions.length)}
			</summary>
			<ul class="flex flex-col px-3 pb-2">
				{#each account.transactions as row (row.transactionId)}
					<li class="flex gap-3 border-t py-2 first:border-t-0">
						<div class="flex min-w-0 flex-1 flex-col">
							<span class="break-words">{describe(row)}</span>
							<span class="text-muted-foreground">
								<time datetime={row.date}>
									{formatDate(row.date)}
								</time>{#if detailsOf(row) !== ''}, {detailsOf(row)}{/if}
							</span>
						</div>
						<span class="shrink-0 text-right tabular-nums">{formatCents(row.amount)}</span>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
{/snippet}

{#snippet accountRow(account: Account)}
	<Table.Row>
		<Table.Cell width="fill">
			<span class="block font-bold break-words whitespace-normal">{account.name}</span>
			<div class="mt-2 whitespace-normal @2xl:hidden">
				<Facts
					facts={[
						{ label: 'Date', value: newDate },
						{
							label: 'Starting Balance',
							value: `${currentOf(account)} → ${balance(account, account.proposedStartingBalance)}`
						},
						{ label: 'Folded', value: String(account.transactions.length) },
						{ label: 'Uncleared delta', value: formatCents(unclearedDelta(account)) },
						{ label: 'Reconciled', value: String(reconciledIn(account)) }
					]}
				/>
			</div>
		</Table.Cell>
		<Table.Cell showFrom="2xl">{newDate}</Table.Cell>
		<Table.Cell align="end" numeric showFrom="2xl">
			{balance(account, account.proposedStartingBalance)}
			<span class="block text-xs text-muted-foreground">Now {currentOf(account)}</span>
		</Table.Cell>
		<Table.Cell align="end" numeric showFrom="2xl">{account.transactions.length}</Table.Cell>
		<Table.Cell align="end" numeric showFrom="2xl">
			{formatCents(unclearedDelta(account))}
		</Table.Cell>
		<Table.Cell align="end" numeric showFrom="2xl">{reconciledIn(account)}</Table.Cell>
	</Table.Row>
{/snippet}

{#snippet blockers(items: readonly MustResolve[])}
	<section aria-label="Blockers" class="min-w-0 rounded-md border border-destructive/50 p-3">
		<Table.Root>
			<Table.Header>
				<Table.Row>
					<Table.Head>Account</Table.Head>
					<Table.Head width="fill">Reason</Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each items as item (item)}
					<Table.Row>
						<Table.Cell>
							<a
								href={resolve('/(app)/transactions/[accountId]', { accountId: item.accountId })}
								class="inline-flex min-h-11 max-w-32 items-center font-bold wrap-anywhere whitespace-normal text-primary underline underline-offset-4"
							>
								{item.accountName}
							</a>
						</Table.Cell>
						<Table.Cell width="fill">
							<span class="block break-words whitespace-normal">{reasonOf(item)}</span>
						</Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root>
	</section>
{/snippet}

{#snippet folding(plan: Folding)}
	<section aria-label="Starting Balances" class="@container flex min-w-0 flex-col gap-3">
		<Table.Root>
			<Table.Header>
				<Table.Row>
					<Table.Head width="fill">Account</Table.Head>
					<Table.Head showFrom="2xl">Date</Table.Head>
					<Table.Head align="end" showFrom="2xl">Starting Balance</Table.Head>
					<Table.Head align="end" showFrom="2xl">Folded</Table.Head>
					<Table.Head align="end" showFrom="2xl">Uncleared delta</Table.Head>
					<Table.Head align="end" showFrom="2xl">Reconciled</Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each plan.accounts as account (account.accountId)}
					{@render accountRow(account)}
				{/each}
			</Table.Body>
		</Table.Root>
		<Facts facts={remappedFacts(plan.cautions)} />
		{#each plan.accounts as account (account.accountId)}
			{@render foldedTransactions(account)}
		{/each}
	</section>
{/snippet}

{#snippet budgetEffect(budget: Extract<Preview, { kind: 'ready' }>['budget'])}
	<section
		aria-label="{formatMonth(budget.month)} budget"
		class="@container flex min-w-0 flex-col gap-3"
	>
		<Table.Root>
			<Table.Header>
				<Table.Row>
					<Table.Head width="fill">{formatMonth(budget.month)} Available</Table.Head>
					<Table.Head align="end" width="fit" showFrom="lg">Now</Table.Head>
					<Table.Head align="end" width="fit">After</Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				<Table.Row>
					<Table.Cell width="fill">
						<span class="block font-bold break-words whitespace-normal">Ready to Assign</span>
						{@render nowOnPhone(budget.readyToAssign.before)}
					</Table.Cell>
					<Table.Cell align="end" numeric showFrom="lg">
						{formatCents(budget.readyToAssign.before)}
					</Table.Cell>
					<Table.Cell align="end" numeric>{formatCents(budget.readyToAssign.after)}</Table.Cell>
				</Table.Row>
				{#each budget.categories as category (category.categoryId)}
					<Table.Row>
						<Table.Cell width="fill">
							<span class="block break-words whitespace-normal">{category.name}</span>
							{@render nowOnPhone(category.before)}
						</Table.Cell>
						<Table.Cell align="end" numeric showFrom="lg">
							{formatCents(category.before)}
						</Table.Cell>
						<Table.Cell align="end" numeric>{formatCents(category.after)}</Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root>
		<Facts facts={budgetFacts(budget)} />
	</section>
{/snippet}

<Dialog.Header>
	<Dialog.Title>Start on {newDate}</Dialog.Title>
</Dialog.Header>

<Facts facts={[{ label: 'Cutover date', value: `${formatDate(from)} → ${newDate}` }]} />

{#if preview.error}
	<p role="alert" class="text-destructive">
		{thrownErrorLabel(preview.error, 'Preview')}
	</p>
{:else if shown === undefined}
	<p role="status" class="text-muted-foreground">Loading…</p>
{:else if shown.kind === 'unsupported'}
	<p data-testid="preview-unsupported">{errorLabel(shown.error, 'Preview')}</p>
{:else if shown.kind === 'nothingBefore'}
	<Facts
		facts={[
			{ label: 'Balances', value: 'Unchanged' },
			{ label: 'Transactions', value: 'Unchanged' },
			...(to > today ? [{ label: `Bank imports before ${newDate}`, value: 'Skipped' }] : [])
		]}
	/>
{:else}
	{#if shown.kind === 'blocked'}
		{@render blockers(shown.mustResolve)}
	{/if}
	{@render folding(shown)}
	{#if shown.kind === 'ready'}
		{@render budgetEffect(shown.budget)}
	{/if}
	{#if needsUnlock}
		<div class="flex items-start gap-3 rounded-md border p-3">
			<div class="pt-0.5">
				<Checkbox
					id="unlock-reconciled"
					aria-describedby="unlock-reconciled-count"
					disabled={moving}
					bind:checked={unlocked}
				/>
			</div>
			<div class="flex min-w-0 flex-col gap-1">
				<Label for="unlock-reconciled">Unlock Reconciled history</Label>
				<p id="unlock-reconciled-count" class="text-sm text-muted-foreground tabular-nums">
					Reconciled → Cleared: {reconciledRows}
				</p>
			</div>
		</div>
	{/if}
{/if}

<Dialog.Footer {error}>
	<Button variant="outline" type="button" disabled={moving} onclick={oncancel}>Cancel</Button>
	{#if shown?.kind === 'nothingBefore'}
		<Button type="button" disabled={moving} onclick={onmove}>Move cutover date</Button>
	{:else if shown?.kind === 'ready'}
		{@const fingerprint = shown.fingerprint}
		<Button
			type="button"
			disabled={moving || (needsUnlock && !unlocked)}
			onclick={() => {
				onconfirm(fingerprint, needsUnlock && unlocked);
			}}
		>
			Move cutover date
		</Button>
	{/if}
</Dialog.Footer>
