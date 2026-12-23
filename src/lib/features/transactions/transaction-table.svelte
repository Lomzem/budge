<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { onMount, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import { afterNavigate } from '$app/navigation';
	import type { Id } from '$convex/_generated/dataModel';
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import * as Table from '$lib/components/ui/table';
	import { ImportDialog } from '$lib/features/imports';
	import { formatCents } from '$lib/shared/domain/money';
	import Facts from '$lib/shared/facts.svelte';
	import ReloadButton from '$lib/shared/reload-button.svelte';
	import { clickedTheRow } from '$lib/shared/rowClick';

	import { bulkPress } from './bulkPress';
	import { getComposer, type Outgoing } from './composer.svelte';
	import type { Placed } from './domain/outgoingRows';
	import type { PayeeGroup } from './payeeGroups';
	import PhoneRow from './phone-row.svelte';
	import { RegisterController } from './register.svelte';
	import { payeeOf, type Row } from './registerRows.svelte';
	import ReviewBar from './review-bar.svelte';
	import { registerDate } from './rowFacts';
	import RowSelect from './row-select.svelte';
	import SelectAll from './select-all.svelte';
	import SelectionBar from './selection-bar.svelte';
	import TransactionChanges from './transaction-changes.svelte';
	import TransactionFilters from './transaction-filters.svelte';
	import TriageSheet from './triage-sheet.svelte';
	import WideRow from './wide-row.svelte';

	let {
		accountId,
		header
	}: { accountId?: Id<'accounts'> | undefined; header: Snippet<[Snippet, boolean]> } = $props();

	const compact = new MediaQuery('(max-width: 639px)', false);
	const register = new RegisterController(() => accountId, compact);
	const { filters } = register;
	const press = bulkPress(register);
	const composer = getComposer();

	let importDialog: { open: () => void } | undefined = $state();
	const scope = $derived(accountId === undefined ? ('all' as const) : ('account' as const));
	const allAccounts = $derived(scope === 'all');
	const clearOfBars = $derived(composer.showsBar ? 'bottom-clear-next' : 'bottom-clear');
	const memoFrom = $derived(allAccounts ? '8xl' : '6xl');
	const PHONE_COLUMNS = 2;

	onMount(() => register.mount());
	onMount(() => register.attach());
	afterNavigate(({ to }) => {
		if (to) filters.arrive(to.url);
	});

	const overlays =
		'[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"]), [role="listbox"]:not([data-state="closed"]), [data-slot="popover-content"]:not([data-state="closed"])';

	function leaveSelectMode(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing || !register.selectMode) return;
		if (event.target instanceof Element && event.target.closest('input, textarea')) return;
		if (document.querySelector(overlays) === null) void register.stopSelecting();
	}

	function shortcutBlocked(event: KeyboardEvent) {
		if (
			event.repeat ||
			event.defaultPrevented ||
			!event.altKey ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.isComposing
		)
			return true;
		if (
			event.target instanceof Element &&
			event.target.closest(
				'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], [data-slot="popover-trigger"], [data-slot="select-trigger"]'
			)
		)
			return true;
		return document.querySelector(overlays) !== null;
	}

	function approveFocusedRow(event: KeyboardEvent) {
		const focusedRowId = document.activeElement
			?.closest('[data-tx-id]')
			?.getAttribute('data-tx-id');
		if (focusedRowId && register.approveFocused(focusedRowId)) event.preventDefault();
	}

	function handleRegisterKeydown(event: KeyboardEvent) {
		if (shortcutBlocked(event)) return;
		const key = event.key.toLowerCase();
		if (event.code === 'KeyN' || key === 'n') {
			if (filters.accountPending) return;
			event.preventDefault();
			register.add();
			return;
		}
		if (event.code !== 'KeyA' && key !== 'a') return;
		if (register.selecting) {
			if (register.selectedUnapproved.length === 0 || register.approveAllBlocked) return;
			event.preventDefault();
			void register.approveEvery();
			return;
		}
		approveFocusedRow(event);
	}
</script>

<svelte:window onkeydowncapture={leaveSelectMode} onkeydown={handleRegisterKeydown} />

{#snippet transactionRow(row: Row)}
	{@const Cells = compact.current ? PhoneRow : WideRow}
	<Table.Row
		weight={row.approved ? 'normal' : 'strong'}
		aria-busy={register.isSaving(row)}
		opens
		data-tx-id={row._id}
		data-state={register.selectMode && register.isSelected(row._id) ? 'selected' : undefined}
		onclick={(event: MouseEvent) => {
			if (!clickedTheRow(event)) return;
			if (!register.selectMode) register.edit(row);
			else if (!register.hasLeft(row)) register.select([row._id], !register.isSelected(row._id));
		}}
	>
		{#if register.selectMode}<RowSelect {register} {row} />{/if}
		<Cells {register} {row} {scope} />
	</Table.Row>
{/snippet}

{#snippet payeeHeading(group: PayeeGroup<Row>, section: string)}
	{@const ids = group.rows.map((row) => row._id)}
	{@const chosen = ids.filter((id) => register.isSelected(id)).length}
	{@const shown = `${String(ids.length)} ${section === '' ? '' : `${section} `}shown`}
	<Table.Row>
		{#if register.selectMode}
			<Table.Cell width="select">
				<span class="-my-1.5 flex justify-center">
					<Checkbox
						look="roomy"
						bind:checked={
							() => chosen === ids.length,
							(checked: boolean) => {
								register.select(ids, checked);
							}
						}
						indeterminate={chosen > 0 && chosen < ids.length}
						disabled={register.bulkBlocked}
						{...press}
						aria-label="Select the {shown} from {group.label}"
					/>
				</span>
			</Table.Cell>
		{/if}
		{#if compact.current}
			<Table.Head
				scope="rowgroup"
				variant="group"
				colspan={register.selectMode ? undefined : PHONE_COLUMNS}
			>
				{@render payeeLabel(group, shown)}
			</Table.Head>
		{:else}
			{#if allAccounts}
				<Table.Cell showFrom="5xl"></Table.Cell>
			{/if}
			<Table.Head scope="rowgroup" variant="group">
				{@render payeeLabel(group, shown)}
			</Table.Head>
			<Table.Cell showFrom="4xl"></Table.Cell>
			<Table.Cell showFrom={memoFrom}></Table.Cell>
			<Table.Cell></Table.Cell>
			<Table.Cell></Table.Cell>
			<Table.Cell showFrom="2xl"></Table.Cell>
		{/if}
	</Table.Row>
{/snippet}

{#snippet payeeRows(group: PayeeGroup<Row>, section: string)}
	<Table.Body>
		{@render payeeHeading(group, section)}
		{#each group.rows as row (row._id)}
			{@render transactionRow(row)}
		{/each}
	</Table.Body>
{/snippet}

{#snippet datedRows(placed: readonly Placed<Row, Outgoing>[])}
	<Table.Body>
		{#each placed as item (item.kind === 'saved' ? item.row._id : item.entry.tempId)}
			{#if item.kind === 'saved'}
				{@render transactionRow(item.row)}
			{:else}
				{@render outgoingRow(item.entry.draft.shown)}
			{/if}
		{/each}
	</Table.Body>
{/snippet}

{#snippet outgoingRow(shown: Outgoing['draft']['shown'])}
	<Table.Row aria-busy="true">
		{#if register.selectMode}<Table.Cell width="select"></Table.Cell>{/if}
		{#if compact.current}
			<Table.Cell>
				<div class="flex justify-between gap-3">
					<span class="min-w-0 truncate">{shown.payeeName ?? 'No Payee'}</span>
					<span class="shrink-0 tabular-nums">{formatCents(shown.amount)}</span>
				</div>
				<div class="flex min-h-8 items-center gap-x-3 text-xs text-muted-foreground">
					<span class="min-w-0 truncate">{shown.categoryName ?? 'Uncategorized'}</span>
					{#if allAccounts}<span class="min-w-0 truncate">{shown.accountName}</span>{/if}
					<time datetime={shown.date} class="shrink-0">{registerDate(shown.date)}</time>
				</div>
			</Table.Cell>
			{#if !register.selectMode}
				<Table.Cell width="trailing" align="center">
					<span class="text-xs text-muted-foreground">Saving…</span>
				</Table.Cell>
			{/if}
		{:else}
			{@render wideOutgoing(shown)}
		{/if}
	</Table.Row>
{/snippet}

{#snippet wideOutgoing(shown: Outgoing['draft']['shown'])}
	<Table.Cell numeric showFrom="2xl">
		<time datetime={shown.date} class="block truncate text-muted-foreground">
			{registerDate(shown.date)}
		</time>
	</Table.Cell>
	{#if allAccounts}
		<Table.Cell showFrom="5xl">
			<span class="block truncate">{shown.accountName}</span>
		</Table.Cell>
	{/if}
	<Table.Cell>
		<span class="block break-words whitespace-normal">{shown.payeeName ?? 'No Payee'}</span>
		<span class="flex flex-wrap gap-x-2 text-xs text-muted-foreground @4xl:hidden">
			<time datetime={shown.date} class="@2xl:hidden">{registerDate(shown.date)}</time>
			<span class="break-words">{shown.categoryName ?? 'Uncategorized'}</span>
		</span>
		{#if allAccounts}
			<span class="block text-xs break-words text-muted-foreground @5xl:hidden">
				{shown.accountName}
			</span>
		{/if}
	</Table.Cell>
	<Table.Cell showFrom="4xl">
		<span class="block truncate">{shown.categoryName ?? 'Uncategorized'}</span>
	</Table.Cell>
	<Table.Cell showFrom={memoFrom}>
		<span class="block truncate">{shown.memo ?? ''}</span>
	</Table.Cell>
	<Table.Cell align="end" numeric>
		{formatCents(shown.amount)}
		<span class="block text-xs text-muted-foreground @2xl:hidden">Saving…</span>
	</Table.Cell>
	<Table.Cell align="center"></Table.Cell>
	<Table.Cell showFrom="2xl">
		<span class="text-muted-foreground">Saving…</span>
	</Table.Cell>
{/snippet}

{#snippet payeeLabel(group: PayeeGroup<Row>, shown: string)}
	<span class="font-semibold break-words text-foreground">{group.label}</span>
	<span class="ms-2 inline-block font-normal whitespace-nowrap">{shown}</span>
{/snippet}

{#snippet actions()}
	<DropdownMenu.Item disabled={filters.accountPending} onSelect={() => importDialog?.open()}>
		Import file
	</DropdownMenu.Item>
	<DropdownMenu.CheckboxItem bind:checked={filters.byPayee} closeOnSelect>
		<span class="flex min-h-9 items-center">Group by Payee</span>
	</DropdownMenu.CheckboxItem>
{/snippet}

{#snippet wideHeader()}
	<Table.Header>
		<Table.Row>
			{#if register.selectMode}
				<Table.Head width="select">
					<span class="-mb-2 flex justify-center"><SelectAll {register} /></span>
				</Table.Head>
			{/if}
			{#if !filters.byPayee}
				<Table.Head width="date" showFrom="2xl">Date</Table.Head>
			{/if}
			{#if allAccounts}
				<Table.Head width="name" showFrom="5xl">Account</Table.Head>
			{/if}
			<Table.Head>{filters.byPayee ? 'Date' : 'Payee'}</Table.Head>
			<Table.Head width="name" showFrom="4xl">Category</Table.Head>
			<Table.Head width="note" showFrom={memoFrom}>Memo</Table.Head>
			<Table.Head width="amount" align="end">Amount</Table.Head>
			<Table.Head width="check" align="center">Cleared</Table.Head>
			<Table.Head width="action" showFrom="2xl">
				<span class="sr-only">Approval</span>
			</Table.Head>
		</Table.Row>
	</Table.Header>
{/snippet}

<div class="flex flex-col gap-3 sm:gap-5">
	{@render header(actions, compact.current)}
	<TransactionFilters
		values={filters.values}
		onchange={(changed) => {
			filters.change(changed);
		}}
		showAccount={allAccounts}
		payees={filters.payeeOptions}
		submitSearch={() => {
			filters.submitSearch();
		}}
	>
		<div class="hidden lg:block">
			<Button
				data-add-transaction
				disabled={filters.accountPending}
				aria-keyshortcuts="Alt+N"
				onclick={() => {
					register.add();
				}}
			>
				<PlusIcon aria-hidden="true" />
				Add Transaction
			</Button>
		</div>
	</TransactionFilters>
	<div
		class={register.problem === ''
			? 'sr-only'
			: [
					'fixed inset-x-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-md border border-destructive bg-popover px-4 py-3 text-sm text-destructive shadow-lg',
					clearOfBars
				]}
	>
		<p role="alert">{register.problem}</p>
		{#if register.needsReload}<ReloadButton />{/if}
	</div>
	<p
		role="status"
		class={register.receiptShown
			? [
					'pointer-events-none fixed inset-x-4 z-30 mx-auto max-w-sm rounded-md border bg-popover px-4 py-2 text-sm break-words shadow-lg',
					clearOfBars
				]
			: 'sr-only'}
	>
		{register.announcement}
	</p>
	{#if register.selectMode}
		<SelectionBar {register} compact={compact.current} />
	{:else}
		<ReviewBar {register} compact={compact.current} />
	{/if}

	<div class={['@container', register.empty && 'hidden', register.selectMode && 'max-sm:pb-16']}>
		<Table.Root layout="fixed">
			{#if compact.current}
				<colgroup>
					{#if register.selectMode}<col class="w-12" />{/if}
					<col />
					{#if !register.selectMode}<col class="w-17" />{/if}
				</colgroup>
				<Table.Header labels="spoken">
					<Table.Row>
						{#if register.selectMode}<Table.Head width="select"></Table.Head>{/if}
						<Table.Head>{filters.byPayee ? 'Date' : 'Payee'}</Table.Head>
						{#if !register.selectMode}<Table.Head width="trailing">Approval</Table.Head>{/if}
					</Table.Row>
				</Table.Header>
			{:else}
				{@render wideHeader()}
			{/if}
			{#each register.sections as section (section.label)}
				{#if filters.byPayee}
					{#each section.payees as group (group.key)}
						{@render payeeRows(group, section.label)}
					{/each}
				{:else}
					{@render datedRows(section.placed)}
				{/if}
			{/each}
		</Table.Root>
	</div>
	{#if register.canShowMore}
		<div>
			<Button
				variant="outline"
				aria-disabled={register.loadingMore}
				onclick={(event: MouseEvent) => {
					register.showMore(event.currentTarget);
				}}
			>
				{#if register.loadingMore}
					Loading…
				{:else if register.searchesFurther}
					Search more Transactions
				{:else}
					Show more
				{/if}
			</Button>
		</div>
	{/if}
</div>

<AlertDialog.Root
	open={register.replacement !== undefined}
	onOpenChange={(open) => {
		if (!open) register.keepTransfer();
	}}
>
	<AlertDialog.Content returnFocus={register.replacementFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>Replace Transfer</AlertDialog.Title>
		</AlertDialog.Header>
		<TransactionChanges changes={register.replacement ?? []} />
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep Transfer</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				onclick={() => {
					register.replaceTransfer();
				}}
			>
				Replace Transfer
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<ImportDialog bind:this={importDialog} defaultAccountId={filters.scopeAccountId} />

<AlertDialog.Root
	open={register.removal !== null}
	onOpenChange={(next) => {
		if (!next) register.keepRemoved();
	}}
>
	<AlertDialog.Content returnFocus={register.removalFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{register.removal?.row.transfer ? 'Delete Transfer' : 'Delete Transaction'}
			</AlertDialog.Title>
		</AlertDialog.Header>
		<Facts
			facts={[
				...(register.removal ? [{ label: 'Payee', value: payeeOf(register.removal.row) }] : []),
				{ label: 'Bank status', value: 'Removed' }
			]}
		/>
		<TransactionChanges changes={register.removalChanges} />
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep it</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={register.resolving}
				onclick={() => register.confirmRemoval()}
			>
				Delete permanently
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<TriageSheet triage={register.triage} {allAccounts} />
