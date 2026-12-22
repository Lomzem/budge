<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { tick, type Snippet } from 'svelte';

	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import * as RadioGroup from '$lib/components/ui/radio-group';
	import { PayeeEditor } from '$lib/features/payees';
	import { getShellQueries } from '$lib/features/shell';
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import type { FocusReturn } from '$lib/shared/focusReturn';
	import OptInChoice from '$lib/shared/opt-in-choice.svelte';
	import SelectField from '$lib/shared/select-field.svelte';
	import SignedInput from '$lib/shared/signed-input.svelte';

	import { NEW_SIDE } from './transactionDraft';
	import type {
		Confirmation,
		DraftFields,
		FocusTarget,
		TransactionEditor
	} from './transactionEditor.svelte';

	let { editor, returnFocus }: { editor: TransactionEditor; returnFocus: FocusReturn } = $props();

	const { payees } = getShellQueries();
	const transaction = $derived(editor.transaction);
	const fields = $derived(editor.fields);
	const split = $derived(editor.split);
	const transfer = $derived(editor.transfer);
	const locked = $derived(editor.locked);
	const saving = $derived(editor.saving);
	const startingBalance = $derived(editor.startingBalance);
	const invalidId = $derived(editor.invalidField && idOf(editor.invalidField));
	let bankChange: HTMLElement | null = $state(null);

	const confirmFocus: FocusReturn = {
		opener: (opened) => (editor.isOpen ? opened : (returnFocus.opener?.(null) ?? null)),
		continuation: () => (editor.isOpen ? undefined : returnFocus.continuation?.()),
		fallback: () => returnFocus.fallback()
	};

	function balanceChange(amount: number) {
		return `${amount > 0 ? '+' : ''}${formatCents(amount)}`;
	}

	function idOf(field: FocusTarget) {
		switch (field.kind) {
			case 'lineCategory':
				return `split-category-${String(field.key)}`;
			case 'lineAmount':
				return `split-amount-${String(field.key)}`;
			default:
				return `transaction-${field.kind}`;
		}
	}

	function marked(id: string) {
		return invalidId === id
			? { 'aria-invalid': true, 'aria-describedby': 'transaction-error' }
			: {};
	}

	async function focusField(id: string | undefined) {
		if (id === undefined) return;
		await tick();
		document.getElementById(id)?.focus();
	}

	async function focusNext(next: Promise<FocusTarget | undefined>) {
		const field = await next;
		if (field) await focusField(idOf(field));
	}

	function submit(event: Event) {
		event.preventDefault();
		void focusNext(editor.submit());
	}

	const linePickers: Record<number, { openPicker: () => void } | undefined> = {};

	async function startSplit() {
		const started = editor.startSplit();
		if (started === undefined) return;
		await tick();
		const control = document.getElementById(idOf(started.field));
		control?.scrollIntoView({ block: 'nearest' });
		control?.focus();
		if (started.picks) linePickers[started.field.key]?.openPicker();
	}

	function addSplitLine() {
		const added = editor.addLine();
		return focusField(added && idOf(added));
	}

	function removeSplitLine(key: number) {
		const next = editor.removeLine(key);
		return focusField(next && idOf(next));
	}

	async function fillAndSelect(event: FocusEvent, key: number) {
		const target = event.currentTarget as HTMLInputElement;
		editor.fillRemainder(key);
		await tick();
		target.select();
	}
</script>

{#snippet remembering(offer: NonNullable<TransactionEditor['remembering']>)}
	{#if offer.already}
		<p class="text-sm text-muted-foreground">Remembered for {offer.payee}: {offer.label}</p>
	{:else}
		<OptInChoice
			bind:checked={
				() => fields.remember,
				(remember: boolean) => {
					editor.edit({ remember });
				}
			}
			label={offer.label}
			hint={offer.hint}
		/>
	{/if}
{/snippet}

{#snippet splitLines()}
	<fieldset class="flex flex-col gap-3 rounded-lg border border-border p-3">
		<legend class="px-1 text-sm font-medium">Split lines (− reverses Direction)</legend>
		<ol class="flex flex-col gap-3">
			{#each editor.lines as line, index (line.key)}
				{@const number = index + 1}
				<li class="flex flex-col gap-2">
					<div class="flex flex-wrap items-end gap-2">
						<div class="flex min-w-40 flex-1 flex-col gap-1">
							<Label for={`split-category-${String(line.key)}`}>Line {number} Category</Label>
							<CategoryPicker
								id={`split-category-${String(line.key)}`}
								bind:this={linePickers[line.key]}
								required
								bind:value={
									() => line.categoryId,
									(categoryId: string) => {
										editor.editLine(line.key, { categoryId });
									}
								}
								{...marked(`split-category-${String(line.key)}`)}
								placeholder="Pick a Category"
								choices={editor.lineChoices(line.categoryId)}
							/>
						</div>
						<div class="flex w-28 flex-col gap-1">
							<Label for={`split-amount-${String(line.key)}`}>Line {number} amount</Label>
							<SignedInput
								id={`split-amount-${String(line.key)}`}
								bind:value={
									() => line.amount,
									(amount: string) => {
										editor.editLine(line.key, { amount });
									}
								}
								onkeydown={(event: KeyboardEvent) => {
									if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey)
										return;
									if (split.complete) return;
									event.preventDefault();
									void addSplitLine();
								}}
								{...marked(`split-amount-${String(line.key)}`)}
								placeholder="0.00"
								autocomplete="off"
								required
								onfocus={(event: FocusEvent) => fillAndSelect(event, line.key)}
							/>
						</div>
					</div>
					<div class="flex flex-wrap items-end justify-between gap-2">
						{#if editor.memoShown(line.key)}
							<div class="flex min-w-40 flex-1 flex-col gap-1">
								<Label for={`split-memo-${String(line.key)}`}>Line {number} memo</Label>
								<Input
									id={`split-memo-${String(line.key)}`}
									bind:value={
										() => line.memo,
										(memo: string) => {
											editor.editLine(line.key, { memo });
										}
									}
									autocomplete="off"
								/>
							</div>
						{:else}
							<div class="-ml-2">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onclick={() => {
										editor.showMemo(line.key);
										return focusField(`split-memo-${String(line.key)}`);
									}}
								>
									<PlusIcon aria-hidden="true" />
									Add memo<span class="sr-only"> to line {number}</span>
								</Button>
							</div>
						{/if}
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={!split.canRemove}
							onclick={() => removeSplitLine(line.key)}
						>
							Remove<span class="sr-only"> line {number}</span>
						</Button>
					</div>
				</li>
			{/each}
		</ol>
		<div class="flex flex-wrap items-center justify-between gap-2">
			<Button
				type="button"
				variant="outline"
				size="sm"
				disabled={!split.canAdd}
				onclick={addSplitLine}
			>
				Add line
			</Button>
			{#if split.fillable && split.remainder !== undefined}
				{@const { key } = split.fillable}
				<Button
					type="button"
					size="sm"
					variant="outline"
					onclick={() => {
						editor.fillRemainder(key);
					}}
				>
					Fill remainder {formatCents(split.remainder)}
				</Button>
			{/if}
			<p aria-live="polite" class="min-w-0 text-right text-sm font-medium tabular-nums">
				{#if split.remainder !== undefined}
					{#if split.complete}
						Fully split
					{:else if split.remainder === 0}
						$0.00 left to split
					{:else if split.remainder > 0}
						{formatCents(split.remainder)} left to split
					{:else}
						{formatCents(-split.remainder)} over the amount
					{/if}{/if}
			</p>
		</div>
	</fieldset>
{/snippet}

{#snippet currentVersion(row: { readonly amount: number; readonly date: string })}
	<p>
		You have <strong class="tabular-nums">{formatCents(row.amount)}</strong>
		on {formatDate(row.date)}.
	</p>
{/snippet}

{#snippet transactionForm()}
	<form class="flex flex-col gap-3 sm:gap-4" novalidate onsubmit={submit}>
		<fieldset class="contents" disabled={saving}>
			{#if editor.bankChange}
				{@const { row: yours, flagged } = editor.bankChange}
				<section
					bind:this={bankChange}
					tabindex="-1"
					aria-labelledby="transaction-bank-change"
					class="flex flex-col gap-3 rounded-lg bg-warning-tint p-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
				>
					<h3 id="transaction-bank-change" class="font-medium text-warning">
						{flagged.every((row) => row.state === 'removed')
							? 'Your bank removed this Transaction'
							: 'Your bank changed this Transaction'}
					</h3>
					{#each flagged as bankRow (bankRow._id)}
						<div class="flex flex-col gap-2">
							{#if bankRow.state === 'changed'}
								<div class="flex flex-col gap-0.5">
									<p>
										The bank now says <strong class="tabular-nums">
											{formatCents(bankRow.amount)}
										</strong>
										on {formatDate(bankRow.date)}.
									</p>
									{@render currentVersion(yours)}
								</div>
							{:else if flagged.length > 1}
								<p>The bank removed it.</p>
							{/if}
							<p class="text-muted-foreground">Bank Text: {bankRow.bankText}</p>
							<div class="flex flex-wrap gap-2">
								<Button
									type="button"
									size="sm"
									disabled={saving}
									onclick={() => {
										if (bankRow.state === 'changed')
											void focusNext(editor.resolveBankRow(bankRow._id, 'bank'));
										else editor.ask({ kind: 'removeWithBank', importId: bankRow._id });
									}}
								>
									{bankRow.state === 'changed' ? "Use the bank's version" : 'Delete it'}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={saving}
									onclick={() => focusNext(editor.resolveBankRow(bankRow._id, 'mine'))}
								>
									Keep mine
								</Button>
							</div>
						</div>
					{/each}
				</section>
			{/if}
			{#if locked}
				<div class="flex flex-wrap items-center justify-between gap-2 text-sm">
					<p class="text-muted-foreground">Reconciled</p>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={saving}
						onclick={() => {
							editor.ask({ kind: 'unlock' });
						}}
					>
						Unlock
					</Button>
				</div>
			{:else if editor.unlocked}
				<p
					role="status"
					class="flex min-h-8 items-center text-sm text-muted-foreground pointer-coarse:min-h-11"
				>
					Unlocked
				</p>
			{/if}
			{#if editor.accountShownAsContext}
				<div class="flex items-center justify-between gap-2 text-sm">
					<p class="min-w-0 truncate">
						<span class="text-muted-foreground">Account</span>
						<span class="font-medium">
							{editor.accountName}
						</span>
					</p>
					<div class="-mr-2">
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onclick={() => {
								editor.changeAccount();
								return focusField('transaction-account');
							}}
						>
							Change<span class="sr-only"> Account</span>
						</Button>
					</div>
				</div>
			{:else}
				<div class="flex flex-col gap-2">
					<Label for="transaction-account">Account</Label>
					<SelectField
						id="transaction-account"
						required
						bind:value={
							() => fields.accountId,
							(accountId: string) => {
								editor.edit({ accountId });
							}
						}
						disabled={locked || startingBalance}
						{...marked('transaction-account')}
						placeholder="Pick an Account"
						choices={editor.accountChoices}
					/>
				</div>
			{/if}
			<div class="flex flex-col gap-2">
				<Label for="transaction-date">Date</Label>
				<Input
					id="transaction-date"
					type="date"
					bind:value={
						() => fields.date,
						(date: string) => {
							editor.edit({ date });
						}
					}
					{...marked('transaction-date')}
					disabled={locked}
					required
				/>
			</div>
			{#if editor.selection.kind !== 'transfer'}
				<PayeeEditor
					bind:value={
						() => fields.payee,
						(payee: string) => {
							editor.edit({ payee });
						}
					}
					choices={payees.data ?? []}
					saved={transaction?.payeeId && transaction.payeeName
						? { _id: transaction.payeeId, name: transaction.payeeName }
						: undefined}
					disabled={startingBalance}
					{saving}
					onrename={(payeeId, name) => {
						editor.payeeRenamed(payeeId, name);
					}}
				/>
			{/if}
			<div class="flex items-start gap-6">
				<fieldset>
					<legend class="mb-2 text-sm font-medium">Direction</legend>
					<RadioGroup.Root
						bind:value={
							() => fields.direction,
							(direction: DraftFields['direction']) => {
								editor.edit({ direction });
							}
						}
						disabled={locked}
					>
						<div class="flex items-center gap-2">
							<RadioGroup.Item value="outflow" id="transaction-outflow" />
							<Label for="transaction-outflow">Outflow</Label>
						</div>
						<div class="flex items-center gap-2">
							<RadioGroup.Item value="inflow" id="transaction-inflow" />
							<Label for="transaction-inflow">Inflow</Label>
						</div>
					</RadioGroup.Root>
				</fieldset>
				<div class="flex min-w-0 flex-1 flex-col gap-2">
					<Label for="transaction-amount">Amount</Label>
					<Input
						id="transaction-amount"
						bind:value={
							() => fields.amount,
							(amount: string) => {
								editor.edit({ amount });
							}
						}
						{...marked('transaction-amount')}
						inputmode="decimal"
						placeholder="0.00"
						autocomplete="off"
						disabled={locked}
						required
					/>
				</div>
			</div>
			<div class="flex flex-col gap-2">
				<Label for="transaction-category">
					{startingBalance ? 'Category' : 'Category or Transfer'}
				</Label>
				<div class="flex items-center gap-2">
					<CategoryPicker
						id="transaction-category"
						searchLabel={startingBalance ? 'Search Categories' : 'Search Categories and Transfers'}
						bind:value={
							() => editor.option,
							(option: string) => {
								editor.choose(option);
							}
						}
						{...marked('transaction-category')}
						placeholder={editor.selection.kind === 'recalling'
							? 'Looking up the remembered Category…'
							: 'Pick a Category'}
						choices={editor.choices}
					/>
					{#if !startingBalance && editor.selection.kind !== 'split'}
						<Button type="button" variant="outline" onclick={startSplit}>Split</Button>
					{/if}
				</div>
				{#if editor.selection.kind === 'recallFailed'}
					<p class="text-sm text-destructive" role="alert">{editor.selection.message}</p>
				{/if}
				{#if editor.remembering}
					{@render remembering(editor.remembering)}
				{/if}
				{#if editor.selection.kind === 'split'}
					{@render splitLines()}
				{/if}
				{#if editor.transferSummary}
					{@const summary = editor.transferSummary}
					<p class="text-sm tabular-nums">
						{summary.accountName}, {balanceChange(summary.amount)} on {formatDate(summary.date)}
						{#if summary.balanceChange !== summary.amount}
							<span class="block">
								{summary.accountName} balance change: {balanceChange(summary.balanceChange)}
							</span>
						{/if}
						{#if summary.replacesImport}
							<span class="block">Replaces the import's date and memo</span>
						{/if}
					</p>
				{/if}
			</div>
			{#if transfer.kind === 'failed'}
				<div class="flex items-center justify-between gap-2">
					<p role="alert" class="text-sm text-destructive">
						{editor.transferError ?? "Couldn't check for matching imports."}
					</p>
					<Button type="button" variant="outline" onclick={() => editor.retryTransfer()}>
						Retry
					</Button>
				</div>
			{:else if transfer.kind === 'loading'}
				<p role="status" class="text-sm text-muted-foreground">Checking for matching imports…</p>
			{:else if transfer.kind === 'loaded'}
				<fieldset>
					<legend class="mb-2 text-sm font-medium">
						{transfer.link === '' ? 'Choose the other side' : 'Other side'}
					</legend>
					<RadioGroup.Root
						value={transfer.link}
						onValueChange={(link: string) => {
							editor.chooseLink(link);
						}}
					>
						{#each transfer.candidates as candidate (candidate._id)}
							<div class="flex items-center gap-2">
								<RadioGroup.Item value={candidate._id} id={`transfer-link-${candidate._id}`} />
								<Label for={`transfer-link-${candidate._id}`}>
									<span class="min-w-0 break-words">
										Link the import {candidate.payeeName ?? ''} on {formatDate(candidate.date)},
										{formatCents(candidate.amount)}
										{#if candidate.memo}<span class="block text-muted-foreground">
												{candidate.memo}
											</span>{/if}
									</span>
								</Label>
							</div>
						{/each}
						<div class="flex items-center gap-2">
							<RadioGroup.Item value={NEW_SIDE} id="transfer-link-new" />
							<Label for="transfer-link-new">
								{transaction?.transfer
									? `Move the existing side from ${transaction.transfer.accountName}`
									: 'Create a new uncleared side'}
							</Label>
						</div>
					</RadioGroup.Root>
				</fieldset>
			{/if}
			{#if editor.memoShown()}
				<div class="flex flex-col gap-2">
					<Label for="transaction-memo">Memo</Label>
					<Input
						id="transaction-memo"
						bind:value={
							() => fields.memo,
							(memo: string) => {
								editor.edit({ memo });
							}
						}
						autocomplete="off"
					/>
				</div>
			{:else}
				<div class="-ml-2">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onclick={() => {
							editor.showMemo();
							return focusField('transaction-memo');
						}}
					>
						<PlusIcon aria-hidden="true" />
						Add memo
					</Button>
				</div>
			{/if}
			{#if transaction && transaction.bankRows.length > 0}
				<section aria-labelledby="transaction-bank-text" class="flex flex-col gap-2">
					<h3 id="transaction-bank-text" class="text-sm font-medium">Bank Text</h3>
					<ul class="flex flex-col gap-2">
						{#each transaction.bankRows as bankRow (bankRow._id)}
							<li class="flex flex-wrap items-center justify-between gap-2 text-sm">
								<span class="min-w-0 break-words text-muted-foreground">{bankRow.bankText}</span>
								{#if bankRow.matched && bankRow.state !== 'removed'}
									<Button
										type="button"
										size="sm"
										variant="outline"
										disabled={saving || locked}
										onclick={() => focusNext(editor.unmatch(bankRow._id))}
									>
										{locked ? 'Unlock to Unmatch' : 'Unmatch'}
									</Button>
								{/if}
							</li>
						{/each}
					</ul>
					{#if transaction.moreBankRows}
						<p class="text-sm text-muted-foreground">Only some Bank Rows are shown.</p>
					{/if}
				</section>
			{/if}
		</fieldset>
		<Dialog.Footer error={editor.error} errorId="transaction-error">
			{#if transaction}
				<div class={['grid', locked && 'invisible']}>
					<Button
						type="button"
						variant="destructive"
						disabled={saving || locked}
						onclick={() => {
							editor.ask({ kind: 'delete' });
						}}
					>
						Delete
					</Button>
				</div>
			{/if}
			{#if !transaction}
				<Button
					type="button"
					variant="outline"
					disabled={saving || editor.waiting}
					onclick={() => focusNext(editor.save('addAnother'))}
				>
					Save and add another
				</Button>
			{/if}
			<Button
				type="submit"
				aria-keyshortcuts={editor.selection.kind === 'split'
					? 'Control+Enter Meta+Enter'
					: undefined}
				disabled={saving || (!editor.approvesWithoutEdits && editor.waiting)}
			>
				{editor.submitLabel}
			</Button>
		</Dialog.Footer>
	</form>
{/snippet}

<Dialog.Root
	bind:open={
		() => editor.isOpen,
		(next: boolean) => {
			editor.requestOpen(next);
		}
	}
>
	<Dialog.Content
		onkeydown={(event: KeyboardEvent) => {
			if (
				editor.selection.kind !== 'split' ||
				event.key !== 'Enter' ||
				event.isComposing ||
				!(event.ctrlKey || event.metaKey)
			)
				return;
			submit(event);
		}}
		onOpenAutoFocus={(event: Event) => {
			if (bankChange !== null) {
				event.preventDefault();
				bankChange.focus();
				return;
			}
			if (!editor.startsAtPayee) return;
			event.preventDefault();
			document.getElementById('transaction-payee')?.focus();
		}}
		{returnFocus}
	>
		<Dialog.Header>
			<Dialog.Title>{transaction ? 'Edit Transaction' : 'Add Transaction'}</Dialog.Title>
		</Dialog.Header>
		{@render transactionForm()}
	</Dialog.Content>
</Dialog.Root>

{#snippet confirmation(
	kind: Confirmation['kind'],
	title: string,
	keep: string,
	action: string,
	description: Snippet
)}
	<AlertDialog.Root
		open={editor.confirmation?.kind === kind}
		onOpenChange={(next) => {
			if (!next) editor.keep();
		}}
	>
		<AlertDialog.Content returnFocus={confirmFocus}>
			<AlertDialog.Header>
				<AlertDialog.Title>{title}</AlertDialog.Title>
				<AlertDialog.Description>{@render description()}</AlertDialog.Description>
			</AlertDialog.Header>
			<AlertDialog.Footer>
				<AlertDialog.Cancel>{keep}</AlertDialog.Cancel>
				<AlertDialog.Action
					variant={kind === 'unlock' ? 'default' : 'destructive'}
					disabled={saving}
					onclick={() => focusNext(editor.confirm())}
				>
					{action}
				</AlertDialog.Action>
			</AlertDialog.Footer>
		</AlertDialog.Content>
	</AlertDialog.Root>
{/snippet}

{#snippet replacedTransfer()}
	{#if editor.confirmation?.kind === 'replaceTransfer'}
		{@const other = editor.confirmation}
		Saving {other.action} the other side of this Transfer. {other.accountName} balance change: {balanceChange(
			other.balanceChange
		)}.
	{/if}
{/snippet}
{#snippet removedSplit()}
	{#if editor.confirmation?.kind === 'removeSplit'}
		Saving removes all {editor.confirmation.lineCount} split lines and their memos.
	{/if}
{/snippet}
{#snippet deletion()}
	{#if transaction}
		{#if transaction.transfer}Both sides will be deleted.{/if}
		{transaction.accountName} balance change: {balanceChange(-transaction.amount)}.
		{#if transaction.transfer}
			{transaction.transfer.accountName} balance change: {balanceChange(transaction.amount)}.
		{/if}
	{/if}
	This can't be undone.
{/snippet}
{#snippet bankRemoval()}
	{#if transaction?.transfer}
		The bank removed it. This permanently deletes it in {transaction.transfer.accountName} too.
	{:else}
		The bank removed it. This permanently deletes it.
	{/if}
{/snippet}
{#snippet unlocking()}
	Returns to Cleared immediately. Reconcile again to lock it.
{/snippet}
{#snippet discarding()}
	{transaction ? 'Your edits to this Transaction' : 'This new Transaction'} won't be saved.
{/snippet}

{@render confirmation(
	'replaceTransfer',
	'Replace this Transfer?',
	'Keep editing',
	editor.submitLabel,
	replacedTransfer
)}
{@render confirmation(
	'removeSplit',
	'Remove these split lines?',
	'Keep editing',
	editor.submitLabel,
	removedSplit
)}
{@render confirmation(
	'delete',
	transaction?.transfer ? 'Delete this Transfer?' : 'Delete this Transaction?',
	'Keep it',
	'Delete',
	deletion
)}
{@render confirmation(
	'removeWithBank',
	transaction?.transfer ? 'Delete this Transfer too?' : 'Delete this Transaction too?',
	'Keep it',
	'Delete',
	bankRemoval
)}
{@render confirmation(
	'unlock',
	'Unlock this Transaction?',
	'Keep it locked',
	'Unlock now',
	unlocking
)}
{@render confirmation('discard', 'Discard your changes?', 'Keep editing', 'Discard', discarding)}
