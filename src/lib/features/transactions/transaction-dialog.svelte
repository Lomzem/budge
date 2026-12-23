<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { tick, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import * as RadioGroup from '$lib/components/ui/radio-group';
	import { PayeeEditor } from '$lib/features/payees';
	import { getShellQueries } from '$lib/features/shell';
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import type { Fact } from '$lib/shared/facts';
	import Facts from '$lib/shared/facts.svelte';
	import type { FocusReturn } from '$lib/shared/focusReturn';
	import OptInChoice from '$lib/shared/opt-in-choice.svelte';
	import SelectField from '$lib/shared/select-field.svelte';
	import SignedInput from '$lib/shared/signed-input.svelte';
	import { viewportPadding } from '$lib/shared/viewportPadding';

	import type { Row } from './registerRows.svelte';
	import TransactionChanges from './transaction-changes.svelte';
	import { deletionChanges, signedCents } from './transactionChanges';
	import { NEW_SIDE, type Field } from './transactionDraft';
	import type { Confirmation, DraftFields, TransactionEditor } from './transactionEditor.svelte';

	let { editor, returnFocus }: { editor: TransactionEditor; returnFocus: FocusReturn } = $props();

	const { payees } = getShellQueries();
	const transaction = $derived(editor.transaction);
	const fields = $derived(editor.fields);
	const split = $derived(editor.split);
	const transfer = $derived(editor.transfer);
	const locked = $derived(editor.locked);
	const deletionTitle = $derived(transaction?.transfer ? 'Delete Transfer' : 'Delete Transaction');
	const saving = $derived(editor.saving);
	const startingBalance = $derived(editor.startingBalance);
	const invalidId = $derived(editor.invalidField && idOf(editor.invalidField));
	let bankChange: HTMLElement | null = $state(null);
	const phone = new MediaQuery('(max-width: 639px)', false);

	const confirmFocus: FocusReturn = {
		opener: (opened) => (editor.isOpen ? opened : (returnFocus.opener?.(null) ?? null)),
		continuation: () => (editor.isOpen ? undefined : returnFocus.continuation?.()),
		fallback: () => returnFocus.fallback()
	};

	function versions(current: string, bank: string) {
		return current === bank ? bank : `${current} → ${bank}`;
	}

	function bankFacts(current: Row, bankRow: Row['bankRows'][number]): Fact[] {
		const text = { label: 'Bank Text', value: bankRow.bankText };
		if (bankRow.state === 'removed')
			return [{ label: 'Bank status', value: 'Removed', tone: 'warning' }, text];
		return [
			{ label: 'Bank status', value: 'Changed', tone: 'warning' },
			{
				label: 'Amount',
				value: versions(formatCents(current.amount), formatCents(bankRow.amount))
			},
			{ label: 'Date', value: versions(formatDate(current.date), formatDate(bankRow.date)) },
			text
		];
	}

	function idOf(field: Field) {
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

	async function focusNext(next: Promise<Field | undefined>) {
		const field = await next;
		if (field) await focusField(idOf(field));
	}

	function submit(event: Event) {
		event.preventDefault();
		void focusNext(editor.submit());
	}

	function toPayee(event: KeyboardEvent) {
		const plainEnter =
			event.key === 'Enter' && !event.isComposing && !event.ctrlKey && !event.metaKey;
		if (!plainEnter || transaction !== undefined) return;
		event.preventDefault();
		const next = editor.selection.kind === 'transfer' ? 'category' : 'payee';
		void focusField(`transaction-${next}`);
	}

	function focusOnOpen(event: Event) {
		event.preventDefault();
		if (bankChange !== null) {
			bankChange.focus();
			return;
		}
		const first = transaction === undefined ? 'amount' : fields.direction;
		document.getElementById(`transaction-${locked ? 'unlock' : first}`)?.focus();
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
			current={offer.current}
		/>
	{/if}
{/snippet}

{#snippet splitLines()}
	<fieldset class="flex flex-col gap-3 rounded-lg border border-border p-3">
		<legend class="px-1 text-sm font-medium">Split lines</legend>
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
						<div class="flex w-28 flex-col gap-1 pointer-coarse:w-36">
							<Label for={`split-amount-${String(line.key)}`}>Line {number} amount</Label>
							<SignedInput
								id={`split-amount-${String(line.key)}`}
								toggleLabel={`Toggle sign for Line ${String(number)}`}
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

{#snippet bankConflict()}
	{#if editor.bankChange}
		{@const { row: yours, flagged } = editor.bankChange}
		<section
			bind:this={bankChange}
			tabindex="-1"
			aria-label="Bank change"
			class="flex flex-col gap-3 rounded-lg bg-warning-tint p-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
		>
			{#each flagged as bankRow (bankRow._id)}
				<div class="flex flex-col gap-2">
					<Facts facts={bankFacts(yours, bankRow)} />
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
							{bankRow.state === 'changed' ? 'Use bank version' : 'Delete it'}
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
{/snippet}

{#snippet lockStatus()}
	{#if locked}
		<div class="flex flex-wrap items-center justify-between gap-2 text-sm">
			<p class="text-muted-foreground">Reconciled</p>
			<Button
				id="transaction-unlock"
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
{/snippet}

{#snippet amountRow()}
	<div class="flex flex-wrap gap-3">
		<div class="min-w-40 flex-1">
			<RadioGroup.Root
				variant="segmented"
				aria-label="Direction"
				bind:value={
					() => fields.direction,
					(direction: DraftFields['direction']) => {
						editor.edit({ direction });
					}
				}
				disabled={locked}
			>
				<RadioGroup.Segment value="outflow" id="transaction-outflow">Outflow</RadioGroup.Segment>
				<RadioGroup.Segment value="inflow" id="transaction-inflow">Inflow</RadioGroup.Segment>
			</RadioGroup.Root>
		</div>
		<div class="min-w-40 flex-1">
			<span class="sr-only"><Label for="transaction-amount">Amount</Label></span>
			<Input
				id="transaction-amount"
				variant="hero"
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
				onkeydown={toPayee}
			/>
		</div>
	</div>
{/snippet}

{#snippet payeeField()}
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
			onadvance={() => void focusField('transaction-category')}
			onrename={(payeeId, name) => {
				editor.payeeRenamed(payeeId, name);
			}}
		/>
	{/if}
{/snippet}

{#snippet categoryField()}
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
				placeholder={editor.selection.kind === 'recalling' ? 'Loading…' : 'Pick a Category'}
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
			<Facts
				label="Other side"
				facts={[
					{
						label: `${summary.accountName ?? 'Account'}, ${formatDate(summary.date)}`,
						value: signedCents(summary.amount)
					},
					...(summary.balanceChange === summary.amount
						? []
						: [
								{
									label: `${summary.accountName ?? 'Account'} balance`,
									value: signedCents(summary.balanceChange)
								}
							]),
					...(summary.replacesImport ? [{ label: 'Import date and memo', value: 'Replaced' }] : [])
				]}
			/>
		{/if}
	</div>
{/snippet}

{#snippet accountField()}
	{#if editor.accountShownAsContext}
		<div class="flex items-end justify-between gap-2">
			<p class="flex min-w-0 flex-col gap-2">
				<span class="text-muted-foreground">Account</span>
				<span class="flex min-h-9 items-center font-medium pointer-coarse:min-h-11">
					<span class="truncate">{editor.accountName}</span>
				</span>
			</p>
			<Button
				type="button"
				variant="ghost"
				onclick={() => {
					editor.changeAccount();
					return focusField('transaction-account');
				}}
			>
				Change<span class="sr-only"> Account</span>
			</Button>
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
{/snippet}

{#snippet dateField()}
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
{/snippet}

{#snippet transferMatch()}
	{#if transfer.kind === 'failed'}
		<div class="flex items-center justify-between gap-2">
			<p role="alert" class="text-sm text-destructive">
				{editor.transferError}
			</p>
			<Button type="button" variant="outline" onclick={() => editor.retryTransfer()}>Retry</Button>
		</div>
	{:else if transfer.kind === 'loading'}
		<p role="status" class="text-sm text-muted-foreground">Matching…</p>
	{:else if transfer.kind === 'loaded'}
		<fieldset>
			<legend class="mb-2 text-sm font-medium">
				{transfer.link === '' ? 'Other side: Required' : 'Other side'}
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
{/snippet}

{#snippet details()}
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
	{#if phone.current && editor.clearable}
		<div class="flex min-h-11 items-center gap-3">
			<Checkbox
				id="transaction-cleared"
				bind:checked={
					() => editor.clearable?.cleared === true,
					(checked: boolean) => {
						editor.setCleared(checked);
					}
				}
			/>
			<Label for="transaction-cleared">Cleared</Label>
		</div>
	{/if}
	{#if transaction && transaction.bankRows.length > 0}
		<fieldset class="flex min-w-0 flex-col gap-2">
			<legend class="mb-2 text-sm font-medium">Bank Text</legend>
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
				<p class="text-sm text-muted-foreground">More Bank Rows not shown</p>
			{/if}
		</fieldset>
	{/if}
{/snippet}

{#snippet transactionForm()}
	<form class="flex min-h-0 flex-1 flex-col" novalidate onsubmit={submit}>
		<Dialog.Body>
			<fieldset class="contents" disabled={saving}>
				{@render bankConflict()}
				{@render lockStatus()}
				{@render amountRow()}
				{@render payeeField()}
				{@render categoryField()}
				<div class="flex flex-wrap items-end gap-3">
					<div class="min-w-40 flex-1">{@render accountField()}</div>
					<div class="min-w-32 flex-1">{@render dateField()}</div>
				</div>
				{@render transferMatch()}
				{@render details()}
			</fieldset>
		</Dialog.Body>
		<Dialog.Footer layout="sheet" error={editor.error} errorId="transaction-error">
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

{#snippet bar()}
	<Dialog.Title>{transaction ? 'Edit Transaction' : 'Add Transaction'}</Dialog.Title>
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
		side={phone.current ? 'bottom' : 'top'}
		layout="sheet"
		{bar}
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
		onOpenAutoFocus={focusOnOpen}
		{returnFocus}
		{@attach viewportPadding}
	>
		{@render transactionForm()}
	</Dialog.Content>
</Dialog.Root>

{#snippet confirmation(
	kind: Confirmation['kind'],
	title: string,
	action: string,
	details?: Snippet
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
			</AlertDialog.Header>
			{@render details?.()}
			<AlertDialog.Footer>
				<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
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
		<TransactionChanges changes={editor.confirmation.changes} />
	{/if}
{/snippet}
{#snippet removedSplit()}
	{#if editor.confirmation?.kind === 'removeSplit'}
		<Facts
			facts={[{ label: 'Split lines', value: `${String(editor.confirmation.lineCount)} → 0` }]}
		/>
	{/if}
{/snippet}
{#snippet deletion()}
	{#if transaction}
		<TransactionChanges changes={deletionChanges(transaction)} />
	{/if}
{/snippet}
{#snippet bankRemoval()}
	<Facts facts={[{ label: 'Bank status', value: 'Removed' }]} />
	{@render deletion()}
{/snippet}
{#snippet unlocking()}
	<Facts facts={[{ label: 'Status', value: 'Reconciled → Cleared' }]} />
{/snippet}

{@render confirmation('replaceTransfer', 'Replace Transfer', editor.submitLabel, replacedTransfer)}
{@render confirmation('removeSplit', 'Remove split lines', editor.submitLabel, removedSplit)}
{@render confirmation('delete', deletionTitle, 'Delete permanently', deletion)}
{@render confirmation('removeWithBank', deletionTitle, 'Delete permanently', bankRemoval)}
{@render confirmation('unlock', 'Unlock Transaction', 'Unlock', unlocking)}
{@render confirmation('discard', 'Discard changes', 'Discard')}
