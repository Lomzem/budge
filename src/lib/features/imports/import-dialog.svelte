<script lang="ts">
	import type { FunctionArgs, FunctionReturnType } from 'convex/server';
	import { useMutation, useQuery } from 'convex-svelte';
	import { untrack } from 'svelte';

	import { api } from '$convex/_generated/api';
	import type { Id } from '$convex/_generated/dataModel';
	import { getAccounts } from '$lib/features/accounts';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import SelectField from '$lib/shared/select-field.svelte';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import type { BankFile } from './domain/bankFiles';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import { mainRegion } from '$lib/shared/focusReturn';
	import { readBankFile } from './readBankFile';
	import { readPublicError } from '$lib/shared/domain/errors';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { getShellQueries } from '$lib/features/shell';

	type FileRows = FunctionArgs<typeof api.imports.functions.commit>['rows'];
	type PreviewCandidate = Extract<
		FunctionReturnType<typeof api.imports.functions.preview>[number],
		{ kind: 'ask' }
	>['candidates'][number];

	let {
		open = $bindable(false),
		defaultAccountId
	}: { open?: boolean; defaultAccountId?: Id<'accounts'> | undefined } = $props();

	const accounts = getAccounts();
	const { settings } = getShellQueries();
	const commit = useMutation(api.imports.functions.commit);

	let accountId = $state('');
	let file: BankFile | undefined = $state();

	let picks: string[] = $state([]);
	let error = $state('');
	let receipt = $state<FunctionReturnType<typeof api.imports.functions.commit>>();
	const review = $derived(receipt && 'review' in receipt ? receipt.review : []);
	let reviewing = $state(false);
	const excluded = $derived(
		file ? file.excluded.beforeCutover + file.excluded.corrections + file.excluded.pending : 0
	);

	const dialog = new DialogSession<object, 'read' | 'save'>();
	const reading = $derived(dialog.pending('read'));
	const saving = $derived(dialog.pending('save'));

	const account = $derived(accounts.find(accountId));
	const cutoverDate = $derived(settings.data?.cutoverDate ?? null);
	let fileField = $state<HTMLInputElement | null>(null);

	const preview = useQuery(
		api.imports.functions.preview,
		() =>
			open && account && file && file.rows.length > 0
				? { accountId: account._id, source: file.source, rows: rowsWithPicks(file) }
				: 'skip',
		{ keepPreviousData: true }
	);
	const decisions = $derived(preview.data ?? []);
	const counts = $derived({
		new: decisions.filter((row) => row.kind === 'new').length,
		match: decisions.filter((row) => row.kind === 'match').length,
		skip: decisions.filter((row) => row.kind === 'skip').length,
		ask: decisions.filter((row) => row.kind === 'ask').length
	});
	const ready = $derived(
		preview.data !== undefined &&
			!preview.isStale &&
			preview.data.length === file?.rows.length &&
			counts.ask === 0 &&
			counts.new + counts.match > 0
	);

	$effect(() => {
		if (open) untrack(reset);
	});

	function reset() {
		dialog.open({});
		receipt = undefined;
		accountId = defaultAccountId ?? accounts.all[0]?._id ?? '';
		file = undefined;
		picks = [];
		error = '';
	}

	async function choose(event: Event & { currentTarget: HTMLInputElement }) {
		const chosen = event.currentTarget.files?.[0];
		file = undefined;
		picks = [];
		error = '';
		if (chosen === undefined || cutoverDate === null) return;
		const opened = await dialog.run('read', () => readBankFile(chosen, cutoverDate));
		if (!opened.ok) error = "Budge couldn't read this file.";
		else if (opened.value.ok) file = opened.value.file;
		else error = opened.value.message;
	}

	function rowsWithPicks({ rows }: BankFile): FileRows {
		return rows.map((row, index) => {
			const pick = picks[index] ?? '';
			if (pick === '') return row;
			return { ...row, pick: pick === 'new' ? 'new' : (pick as Id<'transactions'>) };
		});
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!account || !file || !ready || saving) return;
		error = '';
		const args = {
			includeReview: true,
			accountId: account._id,
			source: file.source,
			rows: rowsWithPicks(file)
		};
		const committed = await dialog.run('save', () => commit(args));
		if (committed.ok) {
			receipt = committed.value;
			open = false;
		} else error = committed.error?.message ?? "Budge couldn't save the import. Try again.";
	}

	const submitLabel = $derived.by(() => {
		if (saving) return 'Importing…';
		if (!ready) return 'Import';
		return `Import ${plural(counts.new + counts.match, 'row', 'rows')}`;
	});

	function plural(count: number, one: string, many: string) {
		return `${String(count)} ${count === 1 ? one : many}`;
	}

	const summary = $derived(
		[
			plural(counts.new, 'new Transaction', 'new Transactions'),
			plural(counts.match, 'Match', 'Matches'),
			`${plural(counts.skip, 'duplicate', 'duplicates')} skipped`,
			...(counts.ask > 0 ? [`${plural(counts.ask, 'row needs', 'rows need')} a pick`] : [])
		].join(', ') + '.'
	);
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		returnFocus={{ fallback: mainRegion }}
		size="wide"
		onOpenAutoFocus={(event: Event) => {
			if (defaultAccountId === undefined) return;
			event.preventDefault();
			fileField?.focus();
		}}
	>
		<Dialog.Header>
			<Dialog.Title>Import a bank file</Dialog.Title>
		</Dialog.Header>
		<form class="flex min-w-0 flex-col gap-4" onsubmit={save}>
			<div class="flex flex-col gap-2">
				<Label for="import-account">Account</Label>
				<SelectField
					id="import-account"
					disabled={saving}
					required
					bind:value={accountId}
					onValueChange={() => (picks = [])}
					placeholder="Pick an Account"
					choices={accounts.all.map((option) => ({ value: option._id, label: option.name }))}
				/>
			</div>
			<div class="flex flex-col gap-2">
				<Label for="import-file">File (Capital One or Discover CSV, or QFX)</Label>
				<Input
					id="import-file"
					type="file"
					accept=".csv,.qfx,.ofx,text/csv"
					bind:ref={fileField}
					onchange={choose}
					disabled={cutoverDate === null || reading || saving}
				/>
				{#if cutoverDate === null}
					<p role="alert" class="text-destructive">Set the cutover date before importing.</p>
				{/if}
			</div>

			{#if file && excluded > 0}
				<details open={file.rows.length === 0}>
					<summary class="min-h-11 cursor-pointer py-3 font-medium">
						{plural(excluded, 'file row excluded', 'file rows excluded')}
					</summary>
					<ul class="text-muted-foreground">
						{#if file.excluded.beforeCutover > 0}
							<li>{file.excluded.beforeCutover} before cutover</li>
						{/if}
						{#if file.excluded.corrections > 0}
							<li>
								{plural(
									file.excluded.corrections,
									'unsupported QFX correction',
									'unsupported QFX corrections'
								)}
							</li>
						{/if}
						{#if file.excluded.pending > 0}
							<li>{file.excluded.pending} pending</li>
						{/if}
					</ul>
				</details>
			{/if}
			{#if reading}
				<p role="status" class="text-muted-foreground">Reading the file…</p>
			{:else if file?.rows.length === 0}
				<p role="status">No rows to import.</p>
			{:else if file}
				<section aria-labelledby="import-preview-heading" class="flex min-w-0 flex-col gap-2">
					<h3 id="import-preview-heading" class="font-medium">Preview</h3>
					{#if preview.data}
						<p role="status">{summary}</p>
					{:else if preview.error}
						<p role="alert" class="text-destructive">
							{readPublicError(preview.error)?.message ?? "Budge couldn't check these rows."}
						</p>
					{:else}
						<p role="status" class="text-muted-foreground">Checking for Matches…</p>
					{/if}
					<div class="flex max-h-80 min-w-0 flex-col">
						<ScrollArea>
							<ul class="@container divide-y pr-3">
								{#each file.rows as row, index (index)}
									<li
										class="flex min-w-0 flex-col gap-2 py-3 @lg:flex-row @lg:items-center @lg:gap-4"
									>
										{@render transaction(row.bankText, row.date, row.amount)}
										<div class="min-w-0 wrap-anywhere @lg:w-2/5">
											{@render outcome(index)}
										</div>
									</li>
								{/each}
							</ul>
						</ScrollArea>
					</div>
				</section>
			{/if}

			<Dialog.Footer {error}>
				<Button type="button" variant="outline" onclick={() => (open = false)}>Cancel</Button>
				<div class="grid min-w-36">
					<Button type="submit" disabled={!ready || saving}>
						{submitLabel}
					</Button>
				</div>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

{#if receipt && !open}
	<div
		class="fixed inset-x-4 bottom-20 z-40 mx-auto flex max-w-md flex-wrap items-center justify-between gap-x-2 rounded-md border bg-popover px-3 py-2 text-sm shadow-lg lg:bottom-6"
	>
		<p role="status" class="w-full">
			{receipt.added} added, {receipt.matched} matched, {receipt.skipped} skipped
		</p>
		{#if review.length}
			<Button variant="link" size="wrap" aria-haspopup="dialog" onclick={() => (reviewing = true)}>
				Review imported Transactions
			</Button>
		{/if}
		<Button
			variant="ghost"
			size="sm"
			onclick={() => {
				receipt = undefined;
				mainRegion()?.focus({ preventScroll: true });
			}}
		>
			Dismiss
		</Button>
	</div>
	<Dialog.Root bind:open={reviewing}>
		<Dialog.Content returnFocus={{ fallback: mainRegion }}>
			<Dialog.Header>
				<Dialog.Title>
					<span class="wrap-anywhere">
						Imported Transactions{account ? ` in ${account.name}` : ''}
					</span>
				</Dialog.Title>
			</Dialog.Header>
			<ul class="min-w-0 divide-y">
				{#each review as row (row._id)}
					<li class="py-2 wrap-anywhere">
						{@render transaction(row.payeeName ?? 'No Payee', row.date, row.amount)}
						{#if row.memo}<span>{row.memo}</span>{/if}
					</li>
				{/each}
			</ul>
			<Dialog.Footer showCloseButton />
		</Dialog.Content>
	</Dialog.Root>
{/if}

{#snippet transaction(name: string, date: string, amount: number)}
	<div class="min-w-0 flex-1">
		<div class="flex flex-wrap justify-between gap-x-3">
			<span class="min-w-0 flex-1 basis-20 font-medium wrap-anywhere">{name}</span>
			<span class="ml-auto tabular-nums">{formatCents(amount)}</span>
		</div>
		<time class="text-muted-foreground tabular-nums" datetime={date}>{formatDate(date)}</time>
	</div>
{/snippet}

{#snippet outcome(index: number)}
	{@const id = `import-pick-${String(index)}`}
	{@const decision = decisions[index]}
	{#if decision === undefined}
		<span class="text-muted-foreground">…</span>
	{:else if (decision.kind === 'skip' || decision.kind === 'new') && decision.alike !== undefined}
		{@render twin(id, index, decision.alike)}
	{:else if decision.kind === 'match'}
		{@render picker(
			id,
			index,
			decision.candidates ?? [decision.transaction],
			decision.transaction._id
		)}
	{:else if decision.kind === 'skip'}
		Duplicate, skipped
	{:else if decision.candidates}
		{@render picker(id, index, decision.candidates, decision.kind === 'new' ? 'new' : '')}
	{:else}
		New
	{/if}
{/snippet}

{#snippet picker(id: string, index: number, candidates: PreviewCandidate[], selected: string)}
	<div class="flex min-w-0 flex-col gap-1 text-sm">
		<label for={id}>Match with</label>
		<SelectField
			{id}
			required
			wrap
			disabled={saving}
			bind:value={
				() => (preview.isStale ? (picks[index] ?? selected) : selected),
				(pick: string) => (picks[index] = pick)
			}
			placeholder="Pick one"
			choices={[
				...candidates.map((candidate) => ({
					value: candidate._id,
					label: `${candidate.payeeName ?? 'No Payee'}, ${formatDate(candidate.date)}${candidate.memo ? `, ${candidate.memo}` : ''}`
				})),
				{ value: 'new', label: 'None, add as new' }
			]}
		/>
	</div>
{/snippet}

{#snippet twin(id: string, index: number, alike: PreviewCandidate)}
	<div class="flex min-w-0 flex-col gap-1 text-sm">
		<label for={id} class="text-warning">
			Likely already here: {alike.payeeName ?? 'No Payee'}, {formatDate(alike.date)}
		</label>
		<SelectField
			{id}
			wrap
			disabled={saving}
			bind:value={() => picks[index] ?? '', (pick: string) => (picks[index] = pick)}
			choices={[
				{ value: '', label: 'Skip this row' },
				{ value: 'new', label: 'Add it as new' }
			]}
		/>
	</div>
{/snippet}
