<script lang="ts">
	import CheckCheckIcon from '@lucide/svelte/icons/check-check';
	import ListTreeIcon from '@lucide/svelte/icons/list-tree';
	import LockIcon from '@lucide/svelte/icons/lock';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import UploadIcon from '@lucide/svelte/icons/upload';
	import type { ClassValue } from 'svelte/elements';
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
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import { formatDate, localToday } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import { clickedTheRow } from '$lib/shared/rowClick';

	import { bankChangeLabel } from './domain/bankChanges';
	import type { PayeeGroup } from './payeeGroups';
	import { payeeOf, RegisterController } from './register.svelte';
	import type { Row } from './registerRows.svelte';
	import { counted } from './selection.svelte';
	import TransactionDialog from './transaction-dialog.svelte';
	import { savedOptionOf } from './transactionDraft';
	import TransactionFilters from './transaction-filters.svelte';

	let {
		accountId,
		header
	}: { accountId?: Id<'accounts'> | undefined; header: Snippet<[Snippet | undefined]> } = $props();

	const compact = new MediaQuery('(max-width: 639px)', false);
	const register = new RegisterController(() => accountId, compact);
	const { filters, focus } = register;

	let importDialog: { open: () => void } | undefined = $state();
	const allAccounts = $derived(accountId === undefined);
	const memoFrom = $derived(allAccounts ? '8xl' : '6xl');
	const linkButton =
		'relative -my-0.5 min-h-6 shrink-0 rounded-sm px-1 font-medium text-foreground underline underline-offset-4 after:absolute after:-inset-x-2 after:-inset-y-2.5 hover:no-underline';

	const currentYear = localToday().slice(0, 4);
	function registerDate(date: string) {
		return formatDate(date, date.slice(0, 4) === currentYear ? 'day' : 'long');
	}

	function bankChangeOf(row: Row) {
		const flagged = row.bankRows.filter((bankRow) => bankRow.state !== 'linked');
		return flagged.length === 1 ? flagged[0] : undefined;
	}

	function categoryOf(row: Row) {
		if (row.transfer) return `${row.amount < 0 ? 'To' : 'From'} ${row.transfer.accountName}`;
		if (row.splits) return 'Split';
		return row.categoryName ?? 'Uncategorized';
	}

	let press: { control: EventTarget | null; rows: Row[]; selected: Row[] } | undefined;
	const bulkPress = {
		onpointerdowncapture(event: PointerEvent) {
			const { rows, selected } = register;
			press = register.bulkBlocked ? undefined : { control: event.currentTarget, rows, selected };
		},
		onpointercancel() {
			press = undefined;
		},
		onclickcapture(event: MouseEvent) {
			if (event.detail === 0) return;
			const start = press;
			press = undefined;
			if (
				start &&
				start.control === event.currentTarget &&
				start.rows === register.rows &&
				start.selected === register.selected
			)
				return;
			event.preventDefault();
			event.stopPropagation();
		}
	};

	onMount(() => register.mount());
	afterNavigate(({ to }) => {
		if (to) filters.arrive(to.url);
	});

	function publishesItsHeight(bar: HTMLElement) {
		const root = document.documentElement;
		const observer = new ResizeObserver(() => {
			root.style.setProperty('--selection-bar-height', `${String(bar.clientHeight)}px`);
		});
		observer.observe(bar);
		return () => {
			observer.disconnect();
			root.style.removeProperty('--selection-bar-height');
		};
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
		return (
			document.querySelector(
				'[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"]:not([data-state="closed"]), [role="listbox"]:not([data-state="closed"]), [data-slot="popover-content"]:not([data-state="closed"])'
			) !== null
		);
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

<svelte:window onkeydown={handleRegisterKeydown} />

{#snippet transactionRow(row: Row)}
	{@const payee = payeeOf(row)}
	{@const bankChange = bankChangeOf(row)}
	{@const looksApproved = row.approved || register.isApproving(row)}
	{@const categoryClass =
		row.categoryName === null && !row.transfer && !row.splits ? 'text-warning' : undefined}
	<Table.Row
		weight={looksApproved ? 'normal' : 'strong'}
		aria-busy={register.isBusy(row)}
		opens
		data-tx-id={row._id}
		data-state={register.isSelected(row._id) ? 'selected' : undefined}
		onclick={(event: MouseEvent) => {
			if (clickedTheRow(event)) register.edit(row);
		}}
	>
		<Table.Cell width="select" data-pick>
			<Checkbox
				bind:checked={
					() => register.isSelected(row._id),
					(checked: boolean) => {
						register.select([row._id], checked);
					}
				}
				aria-label="Select {payee}, {formatDate(row.date)}"
			/>
		</Table.Cell>
		{#if !filters.byPayee}
			<Table.Cell numeric showFrom="2xl">
				<time datetime={row.date} class="block truncate font-normal text-muted-foreground">
					{registerDate(row.date)}
				</time>
			</Table.Cell>
		{/if}
		{#if allAccounts}
			<Table.Cell showFrom="5xl">
				<span class="block truncate">{row.accountName}</span>
			</Table.Cell>
		{/if}
		<Table.Cell>
			<div class="@max-lg:-my-1.5">
				<button
					data-edit={row._id}
					aria-disabled={register.isBusy(row)}
					aria-label="{payee}, {looksApproved ? '' : 'Unapproved, '}edit Transaction on {formatDate(
						row.date
					)}"
					class="block max-w-full min-w-11 rounded-sm text-left hover:underline active:bg-pressed @max-lg:min-h-11 @max-lg:leading-5 pointer-coarse:min-h-11"
					onclick={() => {
						register.edit(row);
					}}
				>
					{#if filters.byPayee}
						<time datetime={row.date} class="font-normal text-muted-foreground tabular-nums">
							{registerDate(row.date)}
						</time>
					{:else}
						<span
							class={[
								'break-words whitespace-normal @4xl:line-clamp-1',
								row.payeeName === null && !row.transfer && 'text-muted-foreground'
							]}
						>
							{payee}
						</span>
					{/if}
				</button>
				{#each row.bankRows as bankRow (bankRow._id)}
					{#if bankRow.state !== 'linked'}
						<span class="block text-xs font-normal break-words whitespace-normal text-warning">
							{bankRow.state === 'removed' ? 'Bank removed this' : bankChangeLabel(row, bankRow)}
						</span>
					{/if}
				{/each}
				<span class="flex min-w-0 flex-wrap gap-x-2 text-xs font-normal text-muted-foreground">
					{#if !filters.byPayee}
						<time datetime={row.date} class="hidden shrink-0 tabular-nums @lg:block @2xl:hidden">
							{registerDate(row.date)}
						</time>
					{/if}
					{@render rowCategory(row, payee, ['@4xl:hidden', categoryClass])}
				</span>
				{#if allAccounts}
					<span
						class="hidden text-xs font-normal break-words text-muted-foreground @lg:block @5xl:hidden"
					>
						{row.accountName}
					</span>
				{/if}
				{#if row.memo}
					<span
						class={[
							'block truncate text-xs font-normal text-muted-foreground',
							allAccounts ? '@8xl:hidden' : '@6xl:hidden'
						]}
					>
						{row.memo}
					</span>
				{/if}
				{#if bankChange}
					<span class="mt-2 mb-1 flex flex-wrap gap-2 font-normal">
						{#if bankChange.state === 'changed'}
							<Button
								data-bank-action={row._id}
								size="sm"
								variant="outline"
								aria-disabled={register.resolving}
								aria-label="Use the bank's {bankChange.amount !== row.amount
									? formatCents(bankChange.amount)
									: formatDate(bankChange.date)}: {payee}, {formatDate(row.date)}"
								onclick={() => register.resolve(row, bankChange._id, 'bank')}
							>
								Use the bank's
							</Button>
						{:else}
							<Button
								data-bank-action={row._id}
								size="sm"
								variant="outline"
								aria-disabled={register.resolving}
								aria-label="Delete it: {payee}, {formatDate(row.date)}"
								onclick={() => {
									register.askToRemove(row, bankChange._id);
								}}
							>
								Delete it
							</Button>
						{/if}
						<Button
							size="sm"
							variant="outline"
							aria-disabled={register.resolving}
							aria-label="Keep mine: {payee}, {formatDate(row.date)}"
							onclick={() => register.resolve(row, bankChange._id, 'mine')}
						>
							Keep mine
						</Button>
					</span>
				{/if}
			</div>
		</Table.Cell>
		<Table.Cell showFrom="4xl">
			{@render rowCategory(row, payee, categoryClass)}
		</Table.Cell>
		<Table.Cell showFrom={memoFrom}>
			<span class="block truncate">{row.memo ?? ''}</span>
		</Table.Cell>
		<Table.Cell align="end" numeric>
			<div class="@max-lg:-my-1.5">
				{formatCents(row.amount)}
				{#if allAccounts}
					<span class="block truncate text-xs font-normal text-muted-foreground @lg:hidden">
						{row.accountName}
					</span>
				{/if}
				{#if !filters.byPayee}
					<time
						datetime={row.date}
						class="block text-xs font-normal text-muted-foreground @lg:hidden"
					>
						{registerDate(row.date)}
					</time>
				{/if}
				<span
					class={[
						'flex items-center justify-end @max-lg:-mx-2 @lg:mt-2',
						row.approved ? '@lg:hidden' : '@2xl:hidden'
					]}
				>
					{#if !row.approved}
						{@render rowApprove(row, payee)}
					{/if}
					<span class="flex h-11 w-12 shrink-0 items-center justify-center @lg:hidden">
						{@render cleared(row, payee)}
					</span>
				</span>
			</div>
		</Table.Cell>
		<Table.Cell align="center" showFrom="lg">
			<span class="flex h-6 items-center justify-center pointer-coarse:h-7">
				{@render cleared(row, payee)}
			</span>
		</Table.Cell>
		<Table.Cell showFrom="2xl">
			{#if !row.approved}
				{@render rowApprove(row, payee)}
			{/if}
		</Table.Cell>
	</Table.Row>
{/snippet}

{#snippet rowApprove(row: Row, payee: string)}
	{@const pending = register.isApproving(row)}
	{@const busy = register.isBusy(row)}
	<button
		type="button"
		data-approve={row._id}
		class="min-h-11 min-w-11 rounded-md font-medium text-primary hover:bg-accent active:bg-pressed aria-disabled:opacity-60 @max-lg:w-16 @max-lg:text-xs @lg:min-h-8 @lg:border @lg:border-input @lg:bg-card @lg:px-2 pointer-coarse:min-h-11"
		aria-disabled={busy}
		onclick={() => register.approve(row)}
		aria-label="{pending ? 'Approving' : 'Approve'} {payee}, {formatDate(row.date)}"
	>
		{#if !pending}
			Approve
		{:else if compact.current}
			Saving…
		{:else}
			Approving…
		{/if}
	</button>
{/snippet}

{#snippet sectionHeading(label: string)}
	<Table.Row>
		<Table.Cell></Table.Cell>
		{#if !filters.byPayee}
			<Table.Cell showFrom="2xl"></Table.Cell>
		{/if}
		{#if allAccounts}
			<Table.Cell showFrom="5xl"></Table.Cell>
		{/if}
		<Table.Head scope="rowgroup">{label}</Table.Head>
		<Table.Cell showFrom="4xl"></Table.Cell>
		<Table.Cell showFrom={memoFrom}></Table.Cell>
		<Table.Cell></Table.Cell>
		<Table.Cell showFrom="lg"></Table.Cell>
		<Table.Cell showFrom="2xl"></Table.Cell>
	</Table.Row>
{/snippet}

{#snippet payeeHeading(group: PayeeGroup<Row>, section: string)}
	{@const ids = group.rows.map((row) => row._id)}
	{@const chosen = ids.filter((id) => register.isSelected(id)).length}
	{@const shown = `${String(ids.length)} ${section === '' ? '' : `${section} `}shown`}
	<Table.Row>
		<Table.Cell width="select">
			<Checkbox
				bind:checked={
					() => chosen === ids.length,
					(checked: boolean) => {
						register.select(ids, checked);
					}
				}
				indeterminate={chosen > 0 && chosen < ids.length}
				disabled={register.bulkBlocked}
				{...bulkPress}
				aria-label="Select the {shown} from {group.label}"
			/>
		</Table.Cell>
		{#if allAccounts}
			<Table.Cell showFrom="5xl"></Table.Cell>
		{/if}
		<Table.Head scope="rowgroup" variant="group" colspan={2} hideFrom="lg">
			{@render payeeLabel(group)}
		</Table.Head>
		<Table.Head scope="rowgroup" variant="group" showFrom="lg">
			{@render payeeLabel(group)}
		</Table.Head>
		<Table.Cell showFrom="4xl"></Table.Cell>
		<Table.Cell showFrom={memoFrom}></Table.Cell>
		<Table.Cell showFrom="lg"></Table.Cell>
		<Table.Cell showFrom="lg"></Table.Cell>
		<Table.Cell showFrom="2xl"></Table.Cell>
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

{#snippet payeeLabel(group: PayeeGroup<Row>)}
	<span class="font-semibold break-words text-foreground">{group.label}</span>
	<span class="ms-2 inline-block font-normal whitespace-nowrap">{group.rows.length} shown</span>
{/snippet}

{#snippet rowCategory(row: Row, payee: string, className: ClassValue | undefined)}
	{@const category = categoryOf(row)}
	{#if row.splits}
		<span class={['min-w-0 break-words whitespace-normal', className]}>
			{category}
			{#each row.splits as line, index (index)}
				{#if line.categoryId === filters.args.categoryId}
					<span class="block tabular-nums">{line.categoryName} {formatCents(line.amount)}</span>
				{/if}
			{/each}
		</span>
	{:else}
		{@const pick = register.categoryOf(row)}
		<span class={['min-w-0', className]}>
			<CategoryPicker
				inline
				disabled={register.isLocked(row)}
				data-category={row._id}
				aria-label="{pick.saving ? 'Saving' : category}, Category of {payee} on {formatDate(
					row.date
				)}"
				searchLabel={row.startingBalance ? 'Search Categories' : 'Search Categories and Transfers'}
				value={pick.picked ?? savedOptionOf(row)}
				shown={pick.picked === undefined ? category : undefined}
				choices={register.choicesFor(row)}
				optIn={register.rememberingFor(row)}
				onValueChange={(option: string, remember: boolean) => {
					register.pickCategory(row, option, remember);
				}}
			/>
		</span>
	{/if}
{/snippet}

{#snippet cleared(row: Row, payee: string)}
	{#if row.reconciled}
		<button
			type="button"
			class="grid size-11 place-items-center rounded-md text-muted-foreground hover:bg-accent active:bg-pressed @lg:h-10 @lg:pointer-coarse:h-11"
			aria-label="Reconciled: {payee}, edit Transaction to unlock"
			aria-disabled={register.isBusy(row)}
			onclick={() => {
				register.edit(row);
			}}
		>
			<LockIcon aria-hidden="true" class="size-4" />
			<span class="sr-only">Reconciled</span>
		</button>
	{:else}
		{@const state = register.clearedOf(row)}
		<Checkbox
			bind:checked={
				() => state.checked, (checked: boolean) => void register.setCleared(row, checked)
			}
			disabled={register.isBusy(row)}
			aria-busy={state.saving}
			aria-label="Cleared: {payee}, {formatDate(row.date)}"
		/>
	{/if}
{/snippet}

{#snippet selectAll()}
	<Checkbox
		bind:checked={
			() => register.rows.length > 0 && register.selected.length === register.rows.length,
			(checked: boolean) => {
				register.select(
					register.rows.map((row) => row._id),
					checked
				);
			}
		}
		indeterminate={register.selecting && register.selected.length < register.rows.length}
		disabled={register.bulkBlocked || register.rows.length === 0}
		{...bulkPress}
		id="transaction-select-all"
		aria-label="Select all {String(register.rows.length)} shown"
	/>
{/snippet}

{#snippet mobileActions()}
	<DropdownMenu.Item disabled={filters.accountPending} onSelect={() => importDialog?.open()}>
		Import file
	</DropdownMenu.Item>
	<DropdownMenu.CheckboxItem bind:checked={filters.byPayee} closeOnSelect>
		<span class="flex min-h-9 items-center">Group by Payee</span>
	</DropdownMenu.CheckboxItem>
{/snippet}

<div class="flex flex-col gap-3 sm:gap-5">
	{@render header(compact.current ? mobileActions : undefined)}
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
		<Button
			bind:ref={focus.addButton}
			disabled={filters.accountPending}
			aria-keyshortcuts="Alt+N"
			onclick={() => {
				register.add();
			}}
			size={compact.current ? 'icon-lg' : 'default'}
		>
			<PlusIcon aria-hidden="true" />
			<span class="max-sm:sr-only">Add Transaction</span>
		</Button>
		{#if !compact.current}
			<Button
				variant="outline"
				disabled={filters.accountPending}
				onclick={() => importDialog?.open()}
			>
				<UploadIcon aria-hidden="true" />
				Import file
			</Button>
		{/if}
	</TransactionFilters>
	<p
		role="alert"
		class={register.problem === ''
			? 'sr-only'
			: 'fixed inset-x-4 bottom-20 z-50 mx-auto max-w-md rounded-md border border-destructive bg-popover px-4 py-3 text-sm text-destructive shadow-lg lg:bottom-6'}
	>
		{register.problem}
	</p>
	<p
		role="status"
		class={register.receiptShown
			? 'pointer-events-none fixed inset-x-4 bottom-20 z-30 mx-auto max-w-sm rounded-md border bg-popover px-4 py-2 text-sm break-words shadow-lg lg:bottom-6'
			: 'sr-only'}
	>
		{register.announcement}
	</p>
	<div
		data-selection-bar={register.selecting ? '' : undefined}
		{@attach publishesItsHeight}
		class={['@container', register.selecting && 'sticky top-0 z-20 border-b bg-background py-2']}
	>
		<div
			class={[
				'flex items-center gap-2 sm:gap-3',
				register.selecting && 'max-sm:flex-col max-sm:items-start'
			]}
		>
			<div class="mr-auto flex min-w-0 items-center">
				{#if compact.current}
					<span class="flex size-11 shrink-0 items-center pl-2">{@render selectAll()}</span>
				{/if}
				<p
					aria-live="polite"
					class="flex min-h-6 max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground max-sm:leading-5"
				>
					{#if register.selecting}
						<span class="truncate font-medium text-foreground">
							{register.selected.length} selected
						</span>
						<button
							type="button"
							aria-label="Clear selection"
							class={linkButton}
							onclick={() => {
								register.clearSelection();
							}}
						>
							Clear
						</button>
					{:else if register.undoable}
						<span class="break-words">{register.undoable.text}</span>
						{#if register.undoable.kind !== 'undone'}
							<button
								bind:this={focus.undoButton}
								type="button"
								disabled={register.undoBlocked}
								class={[linkButton, 'disabled:pointer-events-none disabled:opacity-50']}
								onclick={() => register.undo()}
							>
								Undo
							</button>
						{/if}
					{:else}
						<span class="break-words">{register.result}</span>
					{/if}
				</p>
			</div>
			<div class={register.selecting ? 'flex max-w-full flex-wrap items-center gap-2' : 'contents'}>
				{#if register.selecting}
					<div class="w-32 sm:w-40">
						<CategoryPicker
							bind:value={register.bulkPick}
							aria-label="Category for {counted(
								register.categorizable.length,
								'selected Transaction'
							)}"
							placeholder="Categorize"
							shown={register.categorizingMany ? 'Saving…' : undefined}
							disabled={register.bulkCategoryBlocked}
							choices={register.bulkChoices}
							optIn={{
								label: 'Approve them too',
								hint: '',
								accepts: () => true
							}}
							onValueChange={(option: string, approveToo: boolean) =>
								void register.categorizeSelected(option, approveToo)}
						/>
					</div>
				{/if}
				{#if register.offersApproveAll}
					<Button
						bind:ref={focus.approveAllButton}
						variant="outline"
						size={compact.current ? 'sm' : 'default'}
						aria-disabled={register.approveAllBlocked}
						aria-keyshortcuts={register.selecting && register.selectedUnapproved.length > 0
							? 'Alt+A'
							: undefined}
						{...bulkPress}
						onclick={() => register.approveEvery()}
					>
						<CheckCheckIcon aria-hidden="true" class="max-sm:hidden" />
						{#if register.approvingAll}
							<span class={['text-left', !register.selecting && 'sm:min-w-36']}>Approving…</span>
						{:else if register.selecting && register.selectedUnapproved.length > 0}
							<span class="text-left">
								Approve {register.selectedUnapproved.length}<span class="max-sm:sr-only">
									&nbsp;selected
								</span>
							</span>
						{:else}
							<span class={['text-left', !register.selecting && 'sm:min-w-36']}>
								{register.approveAllLabel}
							</span>
						{/if}
					</Button>
				{/if}
				{#if !compact.current}
					<Button
						variant={filters.byPayee ? 'secondary' : 'outline'}
						aria-pressed={filters.byPayee}
						onclick={() => (filters.byPayee = !filters.byPayee)}
					>
						<ListTreeIcon aria-hidden="true" />
						<span class="max-sm:sr-only">Group by Payee</span>
					</Button>
				{/if}
			</div>
		</div>
		{#if register.selectionNote !== ''}
			<p class="mt-1 text-xs text-muted-foreground">{register.selectionNote}</p>
		{/if}
	</div>

	<div class={['@container', register.rows.length === 0 && 'hidden']}>
		<Table.Root layout="fixed">
			<colgroup>
				<col class="w-8 sm:w-12" />
				{#if compact.current}
					<col /><col class="@max-lg:w-28" />
				{/if}
			</colgroup>
			<Table.Header labels={compact.current ? 'lg' : 'always'}>
				<Table.Row>
					<Table.Head width="select">
						{#if !compact.current}{@render selectAll()}{/if}
					</Table.Head>
					{#if !filters.byPayee}
						<Table.Head width="date" showFrom="2xl">Date</Table.Head>
					{/if}
					{#if allAccounts}
						<Table.Head width="name" showFrom="5xl">Account</Table.Head>
					{/if}
					<Table.Head>
						<span class="@max-lg:sr-only">{filters.byPayee ? 'Date' : 'Payee'}</span>
						<label
							for="transaction-select-all"
							aria-hidden="true"
							class="cursor-pointer @lg:hidden"
							{...bulkPress}
						>
							All {register.rows.length} shown
						</label>
					</Table.Head>
					<Table.Head width="name" showFrom="4xl">Category</Table.Head>
					<Table.Head width="note" showFrom={memoFrom}>Memo</Table.Head>
					<Table.Head width="amount" align="end">
						<span class="@max-lg:sr-only">Amount</span>
					</Table.Head>
					<Table.Head width="check" align="center" showFrom="lg">Cleared</Table.Head>
					<Table.Head width="action" showFrom="2xl">
						<span class="sr-only">Approval</span>
					</Table.Head>
				</Table.Row>
			</Table.Header>
			{#each register.sections as section (section.label)}
				{#if filters.byPayee}
					{#if section.label !== '' && (!compact.current || section.label === 'Approved')}
						<Table.Body>{@render sectionHeading(section.label)}</Table.Body>
					{/if}
					{#each section.payees as group (group.key)}
						{@render payeeRows(group, section.label)}
					{/each}
				{:else}
					<Table.Body>
						{#if section.label !== '' && (!compact.current || section.label === 'Approved')}
							{@render sectionHeading(section.label)}
						{/if}
						{#each section.rows as row (row._id)}
							{@render transactionRow(row)}
						{/each}
					</Table.Body>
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
	open={register.replacement !== null}
	onOpenChange={(open) => {
		if (!open) register.keepTransfer();
	}}
>
	<AlertDialog.Content returnFocus={register.replacementFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>Replace this Transfer?</AlertDialog.Title>
			<AlertDialog.Description>
				{#if register.replacement}
					{@const { row, other } = register.replacement}
					{row.accountName} keeps {formatCents(row.amount)}.
					{#if other.action === 'moves'}
						This moves {formatCents(other.expected.amount)} from {other.accountName}.
					{:else}
						This deletes {formatCents(other.expected.amount)} in {other.accountName}.
					{/if}
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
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

<TransactionDialog editor={register.editor} returnFocus={register.editorFocus} />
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
				{register.removal?.row.transfer
					? 'Delete this Transfer too?'
					: 'Delete this Transaction too?'}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{#if register.removal}
					{@const { row } = register.removal}
					{#if row.transfer}
						The bank removed {payeeOf(row)}. This permanently deletes it in {row.transfer
							.accountName} too.
					{:else}
						The bank removed {payeeOf(row)}. This permanently deletes it.
					{/if}
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep it</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={register.resolving}
				onclick={() => register.confirmRemoval()}
			>
				Delete
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
