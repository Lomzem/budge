<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import ArrowDownUpIcon from '@lucide/svelte/icons/arrow-down-up';
	import XIcon from '@lucide/svelte/icons/x';
	import { tick } from 'svelte';

	import type { Id } from '$convex/_generated/dataModel';
	import { attempt } from '$lib/shared/attempt';
	import { getBudgetMonth, type BudgetView } from './budget.svelte';
	import {
		CategoryActions,
		DeleteCategoryDialog,
		InlineName,
		categoryMenu,
		MenuEntries
	} from '$lib/features/categories';
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { formatCents, parseCents } from '$lib/shared/domain/money';
	import type { FocusDestination } from '$lib/shared/focusReturn';
	import { errorLabel } from '$lib/shared/errorLabel';

	import ActivityLink from './activity-link.svelte';
	import AssignNeededButton from './assign-needed-button.svelte';
	import AssignedInput from './assigned-input.svelte';
	import { availableStatus, describeTarget } from './status';
	import TargetBar from './target-bar.svelte';
	import TargetDialog from './target-dialog.svelte';

	type CategoryBudget = BudgetView['groups'][number]['categories'][number];
	type Step = { id: Id<'categories'>; name: string } | undefined;

	let {
		category,
		hidden = false,
		view,
		editAssigned = false,
		readyToAssign,
		steps,
		onstep,
		onwaiting,
		onmoved,
		onclose,
		focusAfterRemoval
	}: {
		category: CategoryBudget;
		hidden?: boolean;

		view: BudgetView;

		editAssigned?: boolean;

		readyToAssign?: number | undefined;

		steps?: { previous: Step; next: Step } | undefined;
		onwaiting: (id: Id<'categories'>) => void;
		onmoved: (id: Id<'categories'>) => void;
		onstep?: (id: Id<'categories'>) => void;
		onclose: () => void;

		focusAfterRemoval: FocusDestination;
	} = $props();

	const budget = getBudgetMonth();

	// svelte-ignore state_referenced_locally
	const openedForId = category.id;

	const actions = new CategoryActions();

	let moveOpen = $state(false);
	let mode = $state<'intoThis' | 'outOfThis' | 'cover'>('intoThis');
	let submitButton = $state<HTMLElement | null>(null);
	let otherId = $state('');
	let donorPicker: { openPicker: () => void } | undefined = $state();
	let amount = $state('');
	let moving = $state(false);
	let moveError = $state('');
	let moveInvalid: 'move-category' | 'move-amount' | null = $state(null);
	let covering = $state(false);
	let coverError = $state('');
	let done = $state('');
	let renaming = $state(false);
	let actionsTrigger: HTMLElement | null = $state(null);
	let deleteOpen = $state(false);
	let deleteDialog: { reset: () => void } | undefined = $state();
	let targetOpen = $state(false);
	let targetDialog: { reset: () => void } | undefined = $state();
	let section: HTMLElement | undefined = $state();

	const others = $derived(
		[
			...view.groups.map((group) => ({
				key: group.id,
				label: group.name,
				categories: group.categories
			})),
			{ key: 'hidden', label: 'Hidden', categories: view.hidden }
		]
			.map((option) => ({
				...option,
				categories: option.categories.filter((c) => c.id !== openedForId)
			}))
			.filter((option) => option.categories.length > 0)
	);

	const status = $derived(availableStatus(category));

	const menu = $derived(
		categoryMenu(actions, openedForId, {
			moved: (saved) => {
				void saved.then((ok) => {
					if (ok) onmoved(openedForId);
				});
			},
			rename: () => {
				renaming = true;
			},
			remove: () => {
				deleteDialog?.reset();
				deleteOpen = true;
			}
		})
	);
	const READY_TO_ASSIGN_TARGET = '__ready_to_assign__';

	const outgoing = $derived(mode === 'outOfThis');
	const otherLabel = $derived(outgoing ? 'To' : 'From');
	const toReadyToAssign = $derived(outgoing && otherId === READY_TO_ASSIGN_TARGET);
	const other = $derived(others.flatMap((group) => group.categories).find((c) => c.id === otherId));
	const source = $derived(outgoing ? category : other);
	const destination = $derived(outgoing ? other : category);
	const cents = $derived(parseCents(amount));
	const projected = $derived(cents !== undefined && cents > 0 ? cents : 0);
	const readyAfterCover = $derived(view.readyToAssign.amount + category.available);
	const moveChoices = $derived([
		...(outgoing ? [{ value: READY_TO_ASSIGN_TARGET, label: 'Ready to Assign' }] : []),
		...others.map((group) => ({
			group: group.label,
			choices: group.categories.map((choice) => ({
				value: choice.id,
				label: `${choice.name}${choice.payment ? ' payment reserve' : ''} (${formatCents(choice.available)})`
			}))
		}))
	]);

	const breakdown = $derived([
		{ label: 'Carried forward', cents: category.priorAvailable, assigned: false },
		{ label: 'Assigned this month', cents: category.assigned, assigned: true },
		{ label: 'Activity', cents: category.activity, assigned: false }
	]);

	const moveDirty = $derived(otherId !== '' || amount !== '' || moveError !== '');

	function clearMove() {
		if (mode === 'cover') mode = 'intoThis';
		otherId = '';
		amount = '';
		moveError = '';
		moveInvalid = null;
		section?.querySelector<HTMLElement>('#move-category')?.focus();
	}

	function refuseMove(control: 'move-category' | 'move-amount', message: string) {
		moveInvalid = control;
		moveError = message;
		section?.querySelector<HTMLElement>(`#${control}`)?.focus();
	}

	async function moveBackToReadyToAssign(sentCents: number, sentAmount: string) {
		moving = true;
		const ok = await budget.moveToReadyToAssign(category.id, sentCents);
		moving = false;
		if (ok) {
			if (amount === sentAmount) amount = '';
			done = `${category.name} → Ready to Assign ${formatCents(sentCents)}`;
		} else {
			moveError = budget.actionError || 'Move failed';
		}
	}

	async function moveBetweenCategories(
		target: CategoryBudget,
		sentCents: number,
		sentAmount: string
	) {
		const from = outgoing ? category : target;
		const to = outgoing ? target : category;
		moving = true;
		const moved = await attempt(() => budget.moveMoney(from.id, to.id, sentCents));
		moving = false;
		if (!moved.ok) {
			moveError = errorLabel(moved.error, 'Move');
			return;
		}
		if (amount === sentAmount) {
			amount = '';
			if (mode === 'cover') {
				moveOpen = false;
				mode = 'intoThis';
				otherId = '';
				focusAfterSave();
			}
		}
		done = `${from.name} → ${to.name} ${formatCents(sentCents)}`;
	}

	async function move(event: SubmitEvent) {
		event.preventDefault();
		moveError = '';
		moveInvalid = null;
		done = '';
		if (moving || covering) return;
		if (!toReadyToAssign && other === undefined) {
			refuseMove('move-category', 'Category: Required');
			return;
		}
		if (cents === undefined || cents <= 0) {
			refuseMove('move-amount', 'Invalid amount: above $0.00');
			return;
		}
		if (toReadyToAssign) await moveBackToReadyToAssign(cents, amount);
		else if (other !== undefined) await moveBetweenCategories(other, cents, amount);
	}

	function focusAfterSave() {
		if (document.activeElement === document.body || document.activeElement === submitButton)
			section?.focus({ preventScroll: true });
	}

	function announceAssigned(cents: number) {
		done = `Ready to Assign → ${category.name} ${formatCents(cents)}`;
		focusAfterSave();
	}

	async function cover() {
		coverError = '';
		done = '';
		const name = category.name;
		covering = true;
		const covered = await attempt(() => budget.cover(openedForId));
		covering = false;
		if (!covered.ok) {
			coverError = errorLabel(covered.error, 'Cover');
			return;
		}
		done = `Ready to Assign → ${name} ${formatCents(covered.value)}`;
		focusAfterSave();
	}

	async function coverFromCategory() {
		moveOpen = true;
		mode = 'cover';
		otherId = '';
		done = '';
		amount = formatCents(-category.available);
		moveError = '';
		moveInvalid = null;
		await tick();
		const picker = section?.querySelector<HTMLElement>('#move-category');
		picker?.scrollIntoView({ block: 'nearest' });
		picker?.focus();
		donorPicker?.openPicker();
	}

	function swap() {
		if (outgoing && otherId === READY_TO_ASSIGN_TARGET) otherId = '';
		mode = outgoing ? 'intoThis' : 'outOfThis';
	}

	function editTarget() {
		targetDialog?.reset();
		targetOpen = true;
	}

	function keydown(event: KeyboardEvent) {
		const aDialogOfTheInspectorIsOpen = deleteOpen || targetOpen;
		if (event.key === 'Escape' && !event.defaultPrevented && !aDialogOfTheInspectorIsOpen)
			onclose();
	}
</script>

{#snippet stepButton(step: Step, previous: boolean)}
	{#if step}
		<Button
			variant="outline"
			size="wrap"
			aria-label="{previous ? 'Previous' : 'Next'} Category: {step.name}"
			onclick={() => onstep?.(step.id)}
		>
			{#if previous}<ChevronLeftIcon aria-hidden="true" />{/if}
			<span class="min-w-0 truncate">{step.name}</span>
			{#if !previous}<ChevronRightIcon aria-hidden="true" />{/if}
		</Button>
	{:else}
		<span></span>
	{/if}
{/snippet}

{#snippet balanceAfter(after: number)}
	{#if projected && !moving}
		<span aria-hidden="true">→</span>
		<span class="sr-only">after </span>
		<span class={after < 0 ? 'text-destructive' : ''}>{formatCents(after)}</span>
	{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
	bind:this={section}
	id="category-inspector"
	aria-label={category.name}
	tabindex="-1"
	class="flex min-w-0 flex-col gap-4 outline-none sm:gap-5"
	onkeydown={keydown}
>
	<div
		class={[
			'flex items-start justify-between gap-2',
			editAssigned &&
				'sticky -top-5 z-10 -mx-5 -mt-5 border-b bg-popover px-5 pt-5 pb-3 sm:-top-6 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6'
		]}
	>
		<InlineName
			name={category.name}
			label="Category name"
			bind:editing={renaming}
			onsave={(name: string) => actions.rename(openedForId, name)}
			onleave={() => {
				actionsTrigger?.focus();
			}}
		>
			{#snippet children(name: string)}
				<div class="min-w-0 flex-1 text-lg font-semibold break-words">{name}</div>
			{/snippet}
		</InlineName>
		<div class="flex shrink-0 items-center">
			{#if menu.length > 0 && !hidden}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label="{category.name} actions"
								{...props}
								bind:ref={actionsTrigger}
							>
								<EllipsisIcon aria-hidden="true" />
							</Button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content
						align="end"
						onCloseAutoFocus={(event: Event) => {
							if (renaming) event.preventDefault();
						}}
					>
						<MenuEntries menu="dropdown" entries={menu} />
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{/if}
			<Button variant="ghost" size="icon-sm" aria-label="Close {category.name}" onclick={onclose}>
				<XIcon />
			</Button>
		</div>
	</div>
	{#if actions.failure?.id === openedForId}
		<p role="alert" class="-mt-2 text-sm text-destructive">{actions.failure.message}</p>
	{/if}

	{#if readyToAssign !== undefined}
		<p
			class={[
				'-mt-2 flex flex-wrap justify-between gap-x-2 rounded-md px-3 py-1.5 text-sm',
				readyToAssign < 0 ? 'bg-destructive-tint' : 'bg-funded-tint'
			]}
		>
			<span class="whitespace-nowrap">
				Ready to Assign
				{#if budget.hasRefusedAssignmentEdits}<span class="block text-xs">
						Last saved totals
					</span>{/if}
			</span>
			<span
				class={[
					'font-semibold whitespace-nowrap tabular-nums',
					readyToAssign < 0 ? 'text-destructive' : 'text-funded'
				]}
			>
				{formatCents(readyToAssign)}
			</span>
		</p>
	{/if}

	<dl class="flex flex-col gap-2 text-sm">
		{#if hidden}
			<div class="flex items-center justify-between gap-4">
				<dt class="text-muted-foreground">Status</dt>
				<dd>Hidden</dd>
			</div>
		{/if}
		{#each breakdown as row (row.label)}
			{#if editAssigned && row.assigned}
				<div class="flex items-center justify-between gap-4">
					<dt class="min-w-0 text-muted-foreground">{row.label}</dt>
					<dd class="-mr-2 sm:-mr-3">
						{#key view.month}
							<AssignedInput
								month={view.month}
								categoryId={openedForId}
								amount={row.cents}
								label={row.label}
							/>
						{/key}
					</dd>
				</div>
			{:else}
				<div class="flex items-center justify-between gap-4">
					<dt class="min-w-0 text-muted-foreground">{row.label}</dt>
					<dd class="whitespace-nowrap tabular-nums">
						{#if row.label === 'Activity'}
							<ActivityLink {category} month={view.month} />
						{:else}
							{formatCents(row.cents)}
						{/if}
					</dd>
				</div>
			{/if}
		{/each}
		<div class="flex justify-between gap-4 border-t pt-2 font-medium">
			<dt>Available</dt>
			<dd class={['text-right tabular-nums', status?.class]}>
				<span class="whitespace-nowrap">{formatCents(category.available)}</span>

				{#if status?.text && !category.target && !category.payment}
					<span class="block text-xs">{status.text}</span>
				{/if}
			</dd>
		</div>
	</dl>

	{#if steps}
		<nav aria-label="Other Categories" class="-mt-1 grid grid-cols-2 gap-2">
			{#each [steps.previous, steps.next] as step, index (index)}
				{@render stepButton(step, index === 0)}
			{/each}
		</nav>
	{/if}

	{#if category.available < 0}
		<div class="flex flex-col gap-2">
			{#if readyAfterCover < 0}
				<p class="flex flex-wrap justify-between gap-x-2 text-sm text-destructive tabular-nums">
					Ready to Assign after cover <span>{formatCents(readyAfterCover)}</span>
				</p>
			{/if}
			<Button
				size="wrap"
				variant={readyAfterCover < 0 ? 'outline' : 'default'}
				disabled={covering || moving}
				onclick={cover}
			>
				Cover {formatCents(-category.available)} from Ready to Assign
			</Button>
			<Button
				size="wrap"
				variant={readyAfterCover < 0 ? 'default' : 'outline'}
				disabled={covering || moving}
				onclick={() => void coverFromCategory()}
			>
				Cover from another Category
			</Button>
			{#if coverError}<p role="alert" class="text-sm text-destructive">{coverError}</p>{/if}
		</div>
	{/if}

	{#if category.payment}
		{#if category.payment.waitingOn.length > 0 || category.payment.uncovered > 0}
			<div class="border-t pt-4">
				<fieldset class="flex min-w-0 flex-col gap-2">
					<legend class="mb-2 text-sm font-medium">Card payment</legend>
					{#each category.payment.waitingOn as item (item.id)}
						<button
							type="button"
							class="flex min-h-9 items-center justify-between gap-2 rounded-sm text-left text-sm text-warning active:bg-pressed pointer-coarse:min-h-11"
							onclick={() => {
								onwaiting(item.id);
							}}
						>
							<span class="min-w-0 break-words underline underline-offset-4">
								Waiting on {item.name}
							</span>
							<span class="tabular-nums">{formatCents(item.amount)}</span>
						</button>
					{/each}
					{#if category.payment.uncovered > 0}
						<dl class="flex justify-between gap-2 text-sm text-warning">
							<dt>Unfunded debt</dt>
							<dd class="tabular-nums">{formatCents(category.payment.uncovered)}</dd>
						</dl>
						<AssignNeededButton
							categoryId={openedForId}
							needed={category.payment.uncovered}
							variant={category.available < 0 ? 'outline' : 'default'}
							onassigned={announceAssigned}
						/>
					{/if}
				</fieldset>
			</div>
		{/if}
	{:else}
		<div class="border-t pt-4">
			<fieldset class="flex min-w-0 flex-col gap-2">
				<legend class="mb-2 text-sm font-medium">Target</legend>
				{#if category.target}
					<p class="text-sm">{describeTarget(category.target)}</p>
					<TargetBar target={category.target} name={category.name} />
					{#if status?.text}
						<p class={['text-sm', status.class]}>{status.text}</p>
					{/if}
					{#if category.target.needed > 0}
						<AssignNeededButton
							categoryId={openedForId}
							needed={category.target.needed}
							variant={category.available < 0 ? 'outline' : 'default'}
							onassigned={announceAssigned}
						/>
					{/if}
				{/if}
				<Button variant="outline" size="sm" onclick={editTarget}>
					{category.target ? 'Edit Target' : 'Add Target'}
				</Button>
			</fieldset>
		</div>
	{/if}

	<p role="status" class="text-sm font-medium break-words empty:hidden">{done}</p>

	<Button
		variant="outline"
		size="sm"
		aria-expanded={moveOpen}
		onclick={() => {
			moveOpen = !moveOpen;
		}}
	>
		Move money
	</Button>
	{#if moveOpen}
		<form
			class="flex flex-col gap-3"
			aria-label={mode === 'cover' ? 'Cover from another Category' : 'Move money'}
			novalidate
			onsubmit={move}
			onkeydown={(event) => {
				if (event.key !== 'Escape' || event.defaultPrevented || !moveDirty) return;
				event.preventDefault();
				clearMove();
			}}
		>
			{#if mode !== 'cover'}
				<div class="flex flex-wrap items-center justify-between gap-x-1 text-sm">
					<div class="flex min-w-0 flex-wrap gap-x-2">
						<span class="text-muted-foreground" id="move-self">{outgoing ? 'From' : 'To'}</span>
						<p aria-labelledby="move-self" class="min-w-0 break-words">{category.name}</p>
					</div>
					<Button variant="ghost" size="icon-sm" aria-label="Swap From and To" onclick={swap}>
						<ArrowDownUpIcon aria-hidden="true" />
					</Button>
				</div>
			{/if}
			<div class="flex min-w-0 flex-col gap-2">
				<Label for="move-category">{otherLabel}</Label>
				<CategoryPicker
					bind:this={donorPicker}
					id="move-category"
					required
					aria-invalid={moveInvalid === 'move-category' ? true : undefined}
					aria-describedby={moveInvalid === 'move-category' ? 'move-error' : undefined}
					bind:value={otherId}
					wrap
					shown={toReadyToAssign ? 'Ready to Assign' : other?.name}
					placeholder="Pick a Category"
					onValueChange={() => {
						if (moveInvalid === 'move-category') {
							moveInvalid = null;
							moveError = '';
						}
						void tick().then(() => {
							if (mode === 'cover') submitButton?.focus();
							else section?.querySelector<HTMLInputElement>('#move-amount')?.focus();
						});
					}}
					choices={moveChoices}
				/>
			</div>
			{#if source && (destination || toReadyToAssign)}
				{@const previewBalances = [
					{
						id: source.id,
						name: `${source.name}${source.payment ? ' payment reserve' : ''}`,
						available: source.available,
						delta: -projected
					},
					toReadyToAssign
						? {
								id: READY_TO_ASSIGN_TARGET,
								name: 'Ready to Assign',
								available: view.readyToAssign.amount,
								delta: projected
							}
						: {
								id: destination!.id,
								name: `${destination!.name}${destination!.payment ? ' payment reserve' : ''}`,
								available: destination!.available,
								delta: projected
							}
				]}
				<dl class="flex flex-col gap-1 text-sm tabular-nums">
					{#each previewBalances as balance (balance.id)}
						{@const after = balance.available + balance.delta}
						<div class="flex flex-wrap justify-between gap-x-2">
							<dt class="min-w-0 break-words">
								{balance.name}
							</dt>
							<dd class="ml-auto flex flex-wrap justify-end gap-x-1">
								<span class="sr-only">Available </span>{formatCents(balance.available)}
								{@render balanceAfter(after)}
							</dd>
						</div>
					{/each}
				</dl>
				{#if !moving && projected && source.available < projected}
					<p class="text-sm break-words text-destructive">
						{source.name} deficit: {formatCents(projected - source.available)}
					</p>
				{/if}
			{/if}
			<div class="flex flex-col gap-2">
				<Label for="move-amount">Amount</Label>
				<div class="flex flex-wrap items-center gap-2">
					<div class="min-w-24 flex-1 *:text-right *:tabular-nums">
						<Input
							id="move-amount"
							bind:value={amount}
							aria-invalid={moveInvalid === 'move-amount' ? true : undefined}
							aria-describedby={moveInvalid === 'move-amount' ? 'move-error' : undefined}
							inputmode="decimal"
							placeholder="0.00"
							autocomplete="off"
							required
						/>
					</div>
					<Button
						type="submit"
						variant={mode === 'cover' ? 'default' : 'outline'}
						bind:ref={submitButton}
						disabled={moving || covering}
					>
						{#if mode !== 'cover'}
							Move
						{:else if projected}
							Cover {formatCents(projected)}
						{:else}
							Cover
						{/if}
					</Button>
					{#if moveDirty}
						<Button type="button" variant="ghost" onclick={clearMove}>Clear</Button>
					{/if}
				</div>
			</div>
			{#if moveError}<p role="alert" id="move-error" class="text-sm text-destructive">
					{moveError}
				</p>{/if}
		</form>
	{/if}
</aside>

<DeleteCategoryDialog
	bind:this={deleteDialog}
	bind:open={deleteOpen}
	category={{ id: openedForId, name: category.name }}
	groups={actions.groups}
	focusAfterDelete={focusAfterRemoval}
/>

<TargetDialog
	bind:this={targetDialog}
	bind:open={targetOpen}
	category={{ id: openedForId, name: category.name, target: category.target?.definition ?? null }}
/>
