<script lang="ts">
	import type { FunctionArgs, FunctionReturnType } from 'convex/server';
	import { useMutation, useQuery } from 'convex-svelte';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';

	import { api } from '$convex/_generated/api';
	import type { Id } from '$convex/_generated/dataModel';
	import { getAccounts } from '$lib/features/accounts';
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import SignedInput from '$lib/shared/signed-input.svelte';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import OptInChoice from '$lib/shared/opt-in-choice.svelte';
	import type { Choices } from '$lib/shared/choices';
	import SelectField from '$lib/shared/select-field.svelte';
	import * as RadioGroup from '$lib/components/ui/radio-group';
	import { formatDate, localIsoDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import { SPLIT_LINE_LIMIT } from './domain/limits';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import type { FocusReturn } from '$lib/shared/focusReturn';
	import { readPublicError } from '$lib/shared/domain/errors';
	import { getShellQueries } from '$lib/features/shell';

	import { PayeeEditor } from '$lib/features/payees';
	import { categoryChoices, labelOf, rememberCopy, transferChoices } from './categoryChoices';
	import {
		addLine,
		choose,
		chooseLink,
		fillRemainder,
		type Draft,
		type Field,
		type Fields,
		followSaved,
		linkQuery,
		lookupOf,
		memoryQuery,
		NEW_SIDE,
		openDraft,
		optionOf,
		type Remembering,
		removeLine,
		savedCategoryOf,
		transferBalanceChange,
		transactionEdit,
		transactionUnlock,
		view,
		type World
	} from './transactionEditor';

	type Row = FunctionReturnType<typeof api.transactions.functions.list>['page'][number];
	type Edit = FunctionArgs<typeof api.transactions.functions.update>;

	let {
		open = $bindable(false),
		transaction,
		preset,
		defaultAccountId,
		returnFocus,
		ondone,
		ondeleted
	}: {
		open?: boolean;

		transaction?: Row | undefined;
		preset?: string | undefined;
		defaultAccountId?: Id<'accounts'> | undefined;

		returnFocus: FocusReturn;

		ondone?: (message: string) => void;

		ondeleted?: (transactionId: Id<'transactions'>) => void;
	} = $props();

	const accounts = getAccounts();
	const create = useMutation(api.transactions.functions.create);
	const update = useMutation(api.transactions.functions.update);
	const remove = useMutation(api.transactions.functions.remove);
	const approve = useMutation(api.transactions.functions.approve);
	const unmatch = useMutation(api.imports.functions.unmatch);
	const resolveBankChange = useMutation(api.imports.functions.resolveBankChange);
	const unlock = useMutation(api.transactions.functions.unlock);
	const { categories, payees } = getShellQueries();

	const freshDraft = () =>
		openDraft({
			saved: transaction,
			defaultAccountId,
			accounts: accounts.all,
			today: localIsoDate(new Date())
		});
	let draft: Draft = $state(untrack(freshDraft));
	let changingAccount = $state(false);
	let memoShown = $state(false);
	const lineMemosShown = new SvelteSet<number>();
	let error = $state('');
	let invalidField = $state<string | undefined>();
	const dialog = new DialogSession<object, 'write'>();
	const saving = $derived(dialog.pending('write'));
	let confirmDelete = $state(false);
	let confirmReplace = $state<{
		description: string;
		edit: Edit;
		candidates?: typeof candidates;
	}>();
	let confirmBankRemoval = $state<Id<'imports'> | null>(null);
	let unlocked = $state(false);
	let confirmUnlock = $state(false);
	let confirmDiscard = $state(false);
	let pristine = $state('');
	const approveWithoutEdits = $derived(transaction?.approved === false && !changed());
	const submitLabel = $derived.by(() => {
		if (approveWithoutEdits) return 'Approve';
		if (transaction?.approved === false) return 'Save & approve';
		return 'Save';
	});
	let errorChecksDraft = false;

	const locked = $derived(transaction?.reconciled === true);
	const startingBalance = $derived(transaction?.startingBalance === true);
	let bankChangeAsActedOn = untrack(() => transaction);
	const bankChangeShown = $derived.by(() => {
		if (saving || !open) return bankChangeAsActedOn;
		bankChangeAsActedOn = transaction;
		return transaction;
	});
	const flagged = $derived(bankChangeShown?.bankRows.filter((row) => row.state !== 'linked') ?? []);
	let bankChange: HTMLElement | null = $state(null);

	const payeeMemory = useQuery(
		api.payees.functions.lastCategory,
		() => (open ? memoryQuery(draft) : undefined) ?? 'skip'
	);
	const world: World = $derived({
		saved: transaction,
		accounts: accounts.all,
		categories: lookupOf(categories),
		payeeMemory: lookupOf(payeeMemory)
	});
	let retrying = $state(false);

	async function retryTransfer() {
		retrying = true;
		await tick();
		retrying = false;
	}

	const linkCandidates = useQuery(
		api.transactions.functions.transferCandidates,
		() => (open && !retrying ? linkQuery(draft, world) : undefined) ?? 'skip'
	);
	const candidates = $derived(lookupOf(linkCandidates));
	const shown = $derived(view(draft, world, confirmReplace?.candidates ?? candidates));
	const transfer = $derived(shown.transfer);
	const blankLines = $derived(draft.lines.filter((line) => line.amount.trim() === ''));

	function balanceChange(amount: number) {
		return `${amount > 0 ? '+' : ''}${formatCents(amount)}`;
	}

	$effect(() => {
		if (open) untrack(fill);
	});

	$effect(() => {
		if (!open || transaction === undefined) return;
		const live = { date: transaction.date, amount: transaction.amount };
		untrack(() => {
			const untouched = !changed();
			draft = followSaved(draft, live);
			if (untouched) pristine = JSON.stringify(draft);
		});
	});

	function fill(kept?: { readonly accountId: string; readonly date: string }) {
		dialog.open({});
		error = '';
		invalidField = undefined;
		errorChecksDraft = false;
		unlocked = false;
		draft = kept === undefined ? freshDraft() : { ...freshDraft(), ...kept };
		pristine = JSON.stringify(draft);
		changingAccount = false;
		memoShown = draft.memo !== '';
		lineMemosShown.clear();
		for (const line of draft.lines) if (line.memo !== '') lineMemosShown.add(line.key);
		if (preset !== undefined) draft = choose(draft, preset, world);
	}

	const accountShownAsContext = $derived.by(
		() =>
			transaction === undefined &&
			defaultAccountId !== undefined &&
			!changingAccount &&
			invalidField !== 'transaction-account'
	);

	async function reveal(id: string, show: () => void) {
		show();
		await tick();
		document.getElementById(id)?.focus();
	}

	function changed() {
		return JSON.stringify(draft) !== pristine;
	}

	function requestOpen(next: boolean) {
		if (!next && open && !saving && changed()) {
			confirmDiscard = true;
			return;
		}
		open = next;
	}

	function discard() {
		confirmDiscard = false;
		open = false;
	}

	$effect(() => {
		const { payload } = shown;
		untrack(() => {
			if (!errorChecksDraft || payload.kind === 'waiting') return;
			error = payload.kind === 'invalid' ? payload.message : '';
			invalidField = payload.kind === 'invalid' ? idOf(payload.field) : undefined;
		});
	});

	function idOf(field: Field) {
		switch (field.kind) {
			case 'account':
				return 'transaction-account';
			case 'date':
				return 'transaction-date';
			case 'amount':
				return 'transaction-amount';
			case 'category':
				return 'transaction-category';
			case 'lineCategory':
				return `split-category-${String(field.key)}`;
			case 'lineAmount':
				return `split-amount-${String(field.key)}`;
		}
	}

	function marked(id: string) {
		return invalidField === id
			? { 'aria-invalid': true, 'aria-describedby': 'transaction-error' }
			: {};
	}

	const linePickers: Record<number, { openPicker: () => void } | undefined> = {};

	async function startSplit() {
		const fresh = draft.lines.length === 0;
		draft = choose(draft, optionOf({ kind: 'split' }), world);
		await tick();
		const first = draft.lines[0];
		if (!first) return;
		const pick = fresh && !first.categoryId;
		const field = pick || !fresh ? 'split-category' : 'split-amount';
		const control = document.getElementById(`${field}-${String(first.key)}`);
		control?.scrollIntoView({ block: 'nearest' });
		control?.focus();
		if (pick) linePickers[first.key]?.openPicker();
	}

	async function addSplitLine() {
		if (draft.lines.length >= SPLIT_LINE_LIMIT) return;
		draft = addLine(draft);
		errorChecksDraft = false;
		error = '';
		invalidField = undefined;
		await tick();
		const added = draft.lines.at(-1);
		if (added) document.getElementById(`split-category-${String(added.key)}`)?.focus();
	}

	async function removeSplitLine(key: number, index: number) {
		draft = removeLine(draft, key);
		await tick();
		const next = draft.lines[Math.min(index, draft.lines.length - 1)];
		if (next) document.getElementById(`split-category-${String(next.key)}`)?.focus();
	}

	function selectionChoices(): Choices {
		const { transferAccounts } = shown;
		return [
			{ value: optionOf({ kind: 'uncategorized' }), label: 'Uncategorized' },
			...(startingBalance
				? []
				: [{ value: optionOf({ kind: 'split' }), label: 'Split across Categories' }]),
			...categoryChoices(
				categories.data,
				savedCategoryOf(transaction, transaction?.categoryId ?? '')
			),
			...(startingBalance ? [] : transferChoices(transferAccounts))
		];
	}

	function renamed(payeeId: Id<'payees'>, name: string) {
		const untouched = !changed() && transaction?.payeeId === payeeId;
		draft.payee = name;
		if (draft.filledFrom && transaction?.payeeId === payeeId) draft.filledFrom.payeeName = name;
		if (untouched) pristine = JSON.stringify(draft);
		ondone?.('Payee renamed');
	}

	async function write<A>(
		work: () => PromiseLike<A>,
		failure: string,
		done: string,
		succeeded: (value: A) => unknown = () => {
			open = false;
		}
	) {
		const result = await dialog.run('write', work);
		errorChecksDraft = false;
		invalidField = undefined;
		confirmDelete = false;
		confirmUnlock = false;
		confirmBankRemoval = null;
		if (result.ok) {
			succeeded(result.value);
			ondone?.(done);
		} else {
			error = result.error?.message ?? failure;
			if (result.error?.code === 'INVALID_INPUT' && /\b(?:real date|cutover date)\b/i.test(error)) {
				invalidField = 'transaction-date';
				await tick();
				document.getElementById(invalidField)?.focus();
			}
		}
	}

	function submit(event: Event) {
		event.preventDefault();
		if (approveWithoutEdits) void approveTransaction();
		else void save('close');
	}

	async function save(then: 'close' | 'addAnother') {
		const { payload } = shown;
		if (saving || payload.kind === 'waiting') return;
		if (payload.kind === 'invalid') {
			error = payload.message;
			errorChecksDraft = true;
			const id = idOf(payload.field);
			invalidField = id;
			await tick();
			document.getElementById(id)?.focus();
			return;
		}
		const { fields } = payload;
		if (!draft.filledFrom) return saveFields(then, fields);
		const { edit, other } = transactionEdit(draft.filledFrom, fields);
		if (other) {
			confirmReplace = {
				description: `Saving ${other.action} the other side of this Transfer. ${other.accountName} balance change: ${balanceChange(other.balanceChange)}.`,
				candidates,
				edit
			};
			return;
		}
		if (edit.expectedSplit && !fields.splits) {
			confirmReplace = {
				description: `Saving removes all ${String(edit.expectedSplit.lines.length)} split lines and their memos.`,
				edit
			};
			return;
		}
		await saveFields(then, edit);
	}

	async function saveFields(then: 'close' | 'addAnother', fields: Fields | Edit) {
		const kept = { accountId: draft.accountId, date: draft.date };
		const saved =
			transaction?.approved === false ? 'Transaction saved and approved' : 'Transaction saved';
		await write(
			() => ('transactionId' in fields ? update(fields) : create(fields)),
			"Budge couldn't save the Transaction. Try again.",
			'transactionId' in fields ? saved : 'Transaction added',
			then === 'close'
				? undefined
				: async () => {
						fill(kept);
						await tick();
						document.getElementById('transaction-payee')?.focus();
					}
		);
	}

	async function approveTransaction() {
		if (!transaction || saving) return;
		const transactionId = transaction._id;
		await write(
			() => approve({ transactionId }),
			"Budge couldn't approve the Transaction. Try again.",
			'Transaction approved'
		);
	}

	async function unmatchRow(importId: Id<'imports'>) {
		if (locked || saving) return;
		await write(
			() => unmatch({ importId }),
			"Budge couldn't Unmatch the row. Try again.",
			'Bank Row unmatched'
		);
	}

	async function resolveBankRow(importId: Id<'imports'>, keep: 'bank' | 'mine') {
		await write(
			() => resolveBankChange({ importId, keep }),
			"Budge couldn't resolve the bank's change. Try again.",
			keep === 'bank' ? "Took the bank's version" : 'Kept your version'
		);
	}

	async function unlockTransaction() {
		const saved = draft.filledFrom;
		if (!saved || saving) return;
		await write(
			() => unlock(transactionUnlock(saved)),
			"Budge couldn't unlock the Transaction. Try again.",
			'Transaction unlocked',
			(result) => {
				if (result && draft.filledFrom?.transfer) {
					const untouched = !changed();
					draft.filledFrom.transfer = {
						...draft.filledFrom.transfer,
						pairRevision: result.pairRevision
					};
					if (untouched) pristine = JSON.stringify(draft);
				}
				unlocked = true;
				error = '';
			}
		);
	}

	const confirmFocus: FocusReturn = {
		opener: (opened) => (open ? opened : (returnFocus.opener?.(null) ?? null)),
		continuation: () => (open ? undefined : returnFocus.continuation?.()),
		fallback: () => returnFocus.fallback()
	};

	async function deleteTransaction() {
		if (!transaction) return;
		const transactionId = transaction._id;
		await write(
			() => remove({ transactionId }),
			"Budge couldn't delete the Transaction. Try again.",
			'Transaction deleted',
			() => {
				ondeleted?.(transactionId);
				open = false;
			}
		);
	}
</script>

{#snippet remembering(offer: Remembering)}
	{@const choices = selectionChoices()}
	{#if offer.already}
		<p class="text-sm text-muted-foreground">
			Remembered for {offer.payee}: {labelOf(choices, optionOf(shown.selection)) ?? 'This Category'}
		</p>
	{:else}
		{@const copy = rememberCopy(choices, offer.payee, offer.remembered)}
		<OptInChoice bind:checked={draft.remember} label={copy.label} hint={copy.hint} />
	{/if}
{/snippet}

{#snippet splitLines()}
	<fieldset class="flex flex-col gap-3 rounded-lg border border-border p-3">
		<legend class="px-1 text-sm font-medium">Split lines (− reverses Direction)</legend>
		<ol class="flex flex-col gap-3">
			{#each draft.lines as line, index (line.key)}
				{@const saved = savedCategoryOf(transaction, line.categoryId)}
				{@const number = index + 1}
				<li class="flex flex-col gap-2">
					<div class="flex flex-wrap items-end gap-2">
						<div class="flex min-w-40 flex-1 flex-col gap-1">
							<Label for={`split-category-${String(line.key)}`}>Line {number} Category</Label>
							<CategoryPicker
								id={`split-category-${String(line.key)}`}
								bind:this={linePickers[line.key]}
								required
								bind:value={line.categoryId}
								{...marked(`split-category-${String(line.key)}`)}
								placeholder="Pick a Category"
								choices={categoryChoices(categories.data, saved)}
							/>
						</div>
						<div class="flex w-28 flex-col gap-1">
							<Label for={`split-amount-${String(line.key)}`}>Line {number} amount</Label>
							<SignedInput
								id={`split-amount-${String(line.key)}`}
								bind:value={line.amount}
								onkeydown={(event: KeyboardEvent) => {
									if (event.key !== 'Enter' || event.isComposing || event.ctrlKey || event.metaKey)
										return;
									if (shown.remainder === 0 && blankLines.length === 0) return;
									event.preventDefault();
									void addSplitLine();
								}}
								{...marked(`split-amount-${String(line.key)}`)}
								placeholder="0.00"
								autocomplete="off"
								required
								onfocus={async (event: FocusEvent) => {
									const target = event.currentTarget as HTMLInputElement;
									draft = fillRemainder(draft, line.key);
									await tick();
									target.select();
								}}
							/>
						</div>
					</div>
					<div class="flex flex-wrap items-end justify-between gap-2">
						{#if lineMemosShown.has(line.key)}
							<div class="flex min-w-40 flex-1 flex-col gap-1">
								<Label for={`split-memo-${String(line.key)}`}>Line {number} memo</Label>
								<Input
									id={`split-memo-${String(line.key)}`}
									bind:value={line.memo}
									autocomplete="off"
								/>
							</div>
						{:else}
							<div class="-ml-2">
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onclick={() =>
										reveal(`split-memo-${String(line.key)}`, () => lineMemosShown.add(line.key))}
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
							disabled={draft.lines.length <= 2}
							onclick={() => removeSplitLine(line.key, index)}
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
				disabled={draft.lines.length >= SPLIT_LINE_LIMIT}
				onclick={addSplitLine}
			>
				Add line
			</Button>
			{#if blankLines.length === 1 && blankLines[0] && shown.remainder !== undefined && shown.remainder !== 0}
				{@const blank = blankLines[0]}
				<Button
					type="button"
					size="sm"
					variant="outline"
					onclick={() => (draft = fillRemainder(draft, blank.key))}
				>
					Fill remainder {formatCents(shown.remainder)}
				</Button>
			{/if}
			<p aria-live="polite" class="min-w-0 text-right text-sm font-medium tabular-nums">
				{#if shown.remainder !== undefined}
					{#if shown.remainder === 0 && blankLines.length > 0}
						$0.00 left to split
					{:else if shown.remainder === 0}
						Fully split
					{:else if shown.remainder > 0}
						{formatCents(shown.remainder)} left to split
					{:else}
						{formatCents(-shown.remainder)} over the amount
					{/if}{/if}
			</p>
		</div>
	</fieldset>
{/snippet}

{#snippet currentVersion()}
	{#if bankChangeShown}
		<p>
			You have <strong class="tabular-nums">
				{formatCents(bankChangeShown.amount)}
			</strong>
			on {formatDate(bankChangeShown.date)}.
		</p>
	{/if}
{/snippet}

{#snippet transactionForm()}
	<form class="flex flex-col gap-3 sm:gap-4" novalidate onsubmit={submit}>
		<fieldset class="contents" disabled={saving}>
			{#if flagged.length > 0}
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
									{@render currentVersion()}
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
										if (bankRow.state === 'changed') void resolveBankRow(bankRow._id, 'bank');
										else confirmBankRemoval = bankRow._id;
									}}
								>
									{bankRow.state === 'changed' ? "Use the bank's version" : 'Delete it'}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={saving}
									onclick={() => resolveBankRow(bankRow._id, 'mine')}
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
						onclick={() => (confirmUnlock = true)}
					>
						Unlock
					</Button>
				</div>
			{:else if unlocked}
				<p
					role="status"
					class="flex min-h-8 items-center text-sm text-muted-foreground pointer-coarse:min-h-11"
				>
					Unlocked
				</p>
			{/if}
			{#if accountShownAsContext}
				<div class="flex items-center justify-between gap-2 text-sm">
					<p class="min-w-0 truncate">
						<span class="text-muted-foreground">Account</span>
						<span class="font-medium">
							{accounts.all.find((account) => account._id === draft.accountId)?.name ?? ''}
						</span>
					</p>
					<div class="-mr-2">
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onclick={() => reveal('transaction-account', () => (changingAccount = true))}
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
						bind:value={draft.accountId}
						disabled={locked || startingBalance}
						{...marked('transaction-account')}
						placeholder="Pick an Account"
						choices={accounts.all.map((account) => ({ value: account._id, label: account.name }))}
					/>
				</div>
			{/if}
			<div class="flex flex-col gap-2">
				<Label for="transaction-date">Date</Label>
				<Input
					id="transaction-date"
					type="date"
					bind:value={draft.date}
					{...marked('transaction-date')}
					oninput={() => {
						if (invalidField === 'transaction-date' && !errorChecksDraft) {
							error = '';
							invalidField = undefined;
						}
					}}
					disabled={locked}
					required
				/>
			</div>
			{#if shown.selection.kind !== 'transfer'}
				<PayeeEditor
					bind:value={draft.payee}
					choices={payees.data ?? []}
					saved={transaction?.payeeId && transaction.payeeName
						? { _id: transaction.payeeId, name: transaction.payeeName }
						: undefined}
					disabled={startingBalance}
					{saving}
					onrename={renamed}
				/>
			{/if}
			<div class="flex items-start gap-6">
				<fieldset>
					<legend class="mb-2 text-sm font-medium">Direction</legend>
					<RadioGroup.Root bind:value={draft.direction} disabled={locked}>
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
						bind:value={draft.amount}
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
							() => optionOf(shown.selection),
							(option: string) => {
								draft = choose(draft, option, world);
							}
						}
						{...marked('transaction-category')}
						placeholder={shown.selection.kind === 'recalling'
							? 'Looking up the remembered Category…'
							: 'Pick a Category'}
						choices={selectionChoices()}
					/>
					{#if !startingBalance && shown.selection.kind !== 'split'}
						<Button type="button" variant="outline" onclick={startSplit}>Split</Button>
					{/if}
				</div>
				{#if shown.selection.kind === 'recallFailed'}
					<p class="text-sm text-destructive" role="alert">{shown.selection.message}</p>
				{/if}
				{#if shown.remembering}
					{@render remembering(shown.remembering)}
				{/if}
				{#if shown.selection.kind === 'split'}
					{@render splitLines()}
				{/if}
				{#if shown.selection.kind === 'transfer' && shown.payload.kind === 'ready'}
					{@const fields = shown.payload.fields}
					{@const other = shown.transferAccounts.find(
						(account) => account._id === fields.transferAccountId
					)}
					<p class="text-sm tabular-nums">
						{other?.name}, {balanceChange(-fields.amount)} on {formatDate(fields.date)}
						{#if other}
							{@const change = transferBalanceChange(transaction, fields, other._id)}
							{#if change !== -fields.amount}
								<span class="block">{other.name} balance change: {balanceChange(change)}</span>
							{/if}
						{/if}
						{#if fields.transferTransactionId}
							<span class="block">Replaces the import's date and memo</span>
						{/if}
					</p>
				{/if}
			</div>
			{#if transfer.kind === 'failed'}
				<div class="flex items-center justify-between gap-2">
					<p role="alert" class="text-sm text-destructive">
						{readPublicError(linkCandidates.error)?.message ??
							"Couldn't check for matching imports."}
					</p>
					<Button type="button" variant="outline" onclick={retryTransfer}>Retry</Button>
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
						onValueChange={(link: string) => (draft = chooseLink(draft, link))}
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
			{#if memoShown}
				<div class="flex flex-col gap-2">
					<Label for="transaction-memo">Memo</Label>
					<Input id="transaction-memo" bind:value={draft.memo} autocomplete="off" />
				</div>
			{:else}
				<div class="-ml-2">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onclick={() => reveal('transaction-memo', () => (memoShown = true))}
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
										onclick={() => unmatchRow(bankRow._id)}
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
		<Dialog.Footer {error} errorId="transaction-error">
			{#if transaction}
				<div class={['grid', locked && 'invisible']}>
					<Button
						type="button"
						variant="destructive"
						disabled={saving || locked}
						onclick={() => (confirmDelete = true)}
					>
						Delete
					</Button>
				</div>
			{/if}
			{#if !transaction}
				<Button
					type="button"
					variant="outline"
					disabled={saving || shown.payload.kind === 'waiting'}
					onclick={() => save('addAnother')}
				>
					Save and add another
				</Button>
			{/if}
			<Button
				type="submit"
				aria-keyshortcuts={shown.selection.kind === 'split'
					? 'Control+Enter Meta+Enter'
					: undefined}
				disabled={saving || (!approveWithoutEdits && shown.payload.kind === 'waiting')}
			>
				{submitLabel}
			</Button>
		</Dialog.Footer>
	</form>
{/snippet}

<Dialog.Root bind:open={() => open, requestOpen}>
	<Dialog.Content
		onkeydown={(event: KeyboardEvent) => {
			if (
				shown.selection.kind !== 'split' ||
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
			if (transaction !== undefined || defaultAccountId === undefined) return;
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

<AlertDialog.Root
	open={confirmReplace !== undefined}
	onOpenChange={(open) => {
		if (!open) confirmReplace = undefined;
	}}
>
	<AlertDialog.Content returnFocus={confirmFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{confirmReplace?.edit.expectedTransfer?.intent === 'replace'
					? 'Replace this Transfer?'
					: 'Remove these split lines?'}
			</AlertDialog.Title>
			<AlertDialog.Description>{confirmReplace?.description}</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep editing</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={saving || !confirmReplace}
				onclick={() => {
					if (!confirmReplace) return;
					const { edit } = confirmReplace;
					confirmReplace = undefined;
					void saveFields('close', edit);
				}}
			>
				{submitLabel}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={confirmDelete}>
	<AlertDialog.Content returnFocus={confirmFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{transaction?.transfer ? 'Delete this Transfer?' : 'Delete this Transaction?'}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{#if transaction}
					{#if transaction.transfer}Both sides will be deleted.{/if}
					{transaction.accountName} balance change: {balanceChange(-transaction.amount)}.
					{#if transaction.transfer}
						{transaction.transfer.accountName} balance change: {balanceChange(transaction.amount)}.
					{/if}
				{/if}
				This can't be undone.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep it</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={deleteTransaction} disabled={saving}>
				Delete
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
	open={confirmBankRemoval !== null}
	onOpenChange={(next) => {
		if (!next) confirmBankRemoval = null;
	}}
>
	<AlertDialog.Content returnFocus={confirmFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{transaction?.transfer ? 'Delete this Transfer too?' : 'Delete this Transaction too?'}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{#if transaction?.transfer}
					The bank removed it. This permanently deletes it in {transaction.transfer.accountName} too.
				{:else}
					The bank removed it. This permanently deletes it.
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep it</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={saving}
				onclick={() => {
					if (confirmBankRemoval !== null) void resolveBankRow(confirmBankRemoval, 'bank');
				}}
			>
				Delete
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={confirmUnlock}>
	<AlertDialog.Content returnFocus={confirmFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>Unlock this Transaction?</AlertDialog.Title>
			<AlertDialog.Description>
				Returns to Cleared immediately. Reconcile again to lock it.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep it locked</AlertDialog.Cancel>
			<AlertDialog.Action onclick={unlockTransaction} disabled={saving}>
				Unlock now
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={confirmDiscard}>
	<AlertDialog.Content returnFocus={confirmFocus}>
		<AlertDialog.Header>
			<AlertDialog.Title>Discard your changes?</AlertDialog.Title>
			<AlertDialog.Description>
				{transaction ? 'Your edits to this Transaction' : 'This new Transaction'} won't be saved.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep editing</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" onclick={discard}>Discard</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
