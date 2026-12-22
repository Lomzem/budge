<script lang="ts">
	import type { Id } from '$convex/_generated/dataModel';
	import { attempt } from '$lib/shared/attempt';
	import { getBudgetMonth, type BudgetView } from './budget.svelte';
	import CategoryPicker from '$lib/shared/category-picker.svelte';
	import type { Choices } from '$lib/shared/choices';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import * as Popover from '$lib/components/ui/popover';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { neededOf } from './domain/budget';
	import { planRecoverReadyToAssign } from './domain/budgetPlan';
	import { centsToInput, formatCents, parseCents } from '$lib/shared/domain/money';

	import { HeldPerMonth } from './heldPerMonth.svelte';
	import { availableStatus } from './status';

	type CategoryBudget = BudgetView['groups'][number]['categories'][number];

	const READY_TO_ASSIGN = '__ready_to_assign__';

	let {
		category,
		view,
		onselect,
		disabled = false,
		compact = false
	}: {
		category: CategoryBudget;
		view: BudgetView;
		onselect: (id: Id<'categories'>) => void;
		disabled?: boolean;
		compact?: boolean;
	} = $props();

	const budget = getBudgetMonth();
	const status = $derived(availableStatus(category));
	const rta = $derived(view.readyToAssign.amount);
	const deficit = $derived(Math.max(0, -rta));
	const neededForRta = $derived(Math.min(category.available, deficit));
	const shortfall = $derived(Math.max(0, -category.available));
	const readyAfterCover = $derived(rta + category.available);
	const needed = $derived(neededOf(category));
	const donors = $derived(
		shortfall > 0
			? planRecoverReadyToAssign(view, shortfall).donors.filter(
					(donor) => donor.categoryId !== category.id
				)
			: []
	);
	const promoteDonor = $derived(readyAfterCover < 0 && donors.length > 0);

	const popover = new HeldPerMonth(() => (disabled ? null : view.month), false);
	let destination = $state(READY_TO_ASSIGN);
	let amount = $state('');
	let busy = $state(false);
	let error = $state('');

	const actionDisabled = $derived.by(() => busy || disabled || budget.applyingPlan);
	const typedCents = $derived(parseCents(amount));
	const exceedsAvailable = $derived(typedCents !== undefined && typedCents > category.available);

	const uid = $props.id();
	const amountId = `${uid}-amount`;
	const destinationId = `${uid}-to`;

	const destinationChoices = $derived.by((): Choices => {
		const groups = [
			...view.groups.map((group) => ({
				group: group.name,
				choices: group.categories
					.filter((item) => item.id !== category.id)
					.map((item) => ({
						value: item.id,
						label: `${item.name} (${formatCents(item.available)})`
					}))
			})),
			{
				group: 'Hidden',
				choices: view.hidden
					.filter((item) => item.id !== category.id)
					.map((item) => ({
						value: item.id,
						label: `${item.name} (${formatCents(item.available)})`
					}))
			}
		].filter((group) => group.choices.length > 0);
		return [{ value: READY_TO_ASSIGN, label: 'Ready to Assign' }, ...groups];
	});

	function resetForm() {
		error = '';
		destination = READY_TO_ASSIGN;
		const suggested = deficit > 0 ? neededForRta : category.available;
		amount = suggested > 0 ? centsToInput(suggested) : '';
	}

	async function moveToRta(cents: number) {
		if (actionDisabled || cents <= 0) return;
		busy = true;
		error = '';
		const ok = await budget.moveToReadyToAssign(category.id, cents);
		busy = false;
		if (ok) popover.current = false;
		else error = budget.actionError || "Couldn't move money.";
	}

	async function submitMove(event: SubmitEvent) {
		event.preventDefault();
		if (actionDisabled) return;
		error = '';
		const cents = parseCents(amount);
		if (cents === undefined || cents <= 0) {
			error = 'Enter an amount above zero.';
			return;
		}
		if (destination === READY_TO_ASSIGN) {
			await moveToRta(cents);
			return;
		}
		busy = true;
		const moved = await attempt(() =>
			budget.moveMoney(category.id, destination as Id<'categories'>, cents)
		);
		busy = false;
		if (moved.ok) popover.current = false;
		else error = moved.error?.message ?? "Couldn't move money.";
	}

	async function coverFromRta() {
		if (actionDisabled) return;
		busy = true;
		error = '';
		const covered = await attempt(() => budget.cover(category.id));
		busy = false;
		if (covered.ok) popover.current = false;
		else error = covered.error?.message ?? "Couldn't cover overspending.";
	}

	async function coverFromDonor(donorId: Id<'categories'>, cents: number) {
		if (actionDisabled || cents <= 0) return;
		busy = true;
		error = '';
		const moved = await attempt(() => budget.moveMoney(donorId, category.id, cents));
		busy = false;
		if (moved.ok) popover.current = false;
		else error = moved.error?.message ?? "Couldn't cover overspending.";
	}

	async function assignTarget() {
		if (actionDisabled) return;
		busy = true;
		error = '';
		const added = await budget.assignNeeded(category.id, 'table');
		busy = false;
		if (added !== undefined) popover.current = false;
		else error = budget.fundingError(category.id, 'table') ?? "Couldn't assign money.";
	}
</script>

<Popover.Root
	bind:open={popover.current}
	onOpenChange={(next) => {
		if (next) resetForm();
	}}
>
	<Popover.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				{disabled}
				data-available-action={compact ? undefined : category.id}
				data-available-action-compact={compact ? category.id : undefined}
				aria-label="Available for {category.name}: {formatCents(category.available)}"
				class={[
					compact
						? 'inline-flex items-center rounded-sm text-xs font-medium tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring max-sm:leading-4'
						: 'inline-flex items-center rounded-sm border border-border/70 px-1.5 font-medium tabular-nums underline-offset-4 transition-colors hover:border-input hover:bg-muted hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
					status?.class
				]}
			>
				{#if compact}<span class="sr-only">Available </span>{/if}{formatCents(category.available)}
			</button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content align="end">
		<div class="flex flex-col gap-3 p-3">
			<div class="flex items-baseline justify-between gap-2">
				<p class="min-w-0 truncate font-semibold">{category.name}</p>
				<span class={['text-sm font-semibold tabular-nums', status?.class]}>
					{formatCents(category.available)}
				</span>
			</div>

			{#if category.available > 0}
				<div class="flex flex-col gap-1.5">
					{#if deficit > 0}
						<Button
							size="wrap"
							disabled={actionDisabled}
							onclick={() => void moveToRta(neededForRta)}
						>
							Move {formatCents(neededForRta)} to Ready to Assign
						</Button>
					{/if}
					{#if deficit === 0 || category.available > deficit}
						<Button
							variant={deficit > 0 ? 'outline' : 'secondary'}
							size="wrap"
							disabled={actionDisabled}
							onclick={() => void moveToRta(category.available)}
						>
							Move all to Ready to Assign
						</Button>
					{/if}
				</div>
				<form class="flex flex-col gap-2 border-t pt-2.5" onsubmit={submitMove}>
					<div class="flex flex-col gap-1">
						<Label for={amountId}>Amount</Label>
						<div class="*:text-right *:tabular-nums">
							<Input
								id={amountId}
								bind:value={amount}
								inputmode="decimal"
								placeholder="0.00"
								autocomplete="off"
							/>
						</div>
						{#if exceedsAvailable && typedCents !== undefined}
							<p class="text-xs text-destructive tabular-nums">
								Exceeds available by {formatCents(typedCents - category.available)}
							</p>
						{/if}
					</div>
					<div class="flex flex-col gap-1">
						<Label for={destinationId}>To</Label>
						<CategoryPicker
							id={destinationId}
							bind:value={destination}
							choices={destinationChoices}
							placeholder="Pick destination"
							wrap
						/>
					</div>
					<Button type="submit" size="sm" variant="outline" disabled={actionDisabled}>Move</Button>
				</form>
			{:else if category.available < 0}
				{#if readyAfterCover < 0}
					<p class="flex flex-wrap justify-between gap-x-2 text-xs text-destructive tabular-nums">
						Ready to Assign after cover <span>{formatCents(readyAfterCover)}</span>
					</p>
				{/if}
				<Button
					variant={readyAfterCover < 0 ? 'outline' : 'default'}
					size="wrap"
					disabled={actionDisabled}
					onclick={() => void coverFromRta()}
				>
					Cover {formatCents(shortfall)} from Ready to Assign
				</Button>
				{#if donors.length > 0}
					<div class="flex max-h-48 flex-col border-t pt-2">
						<ScrollArea>
							<div class="flex flex-col gap-1 pr-2 pb-1">
								{#each donors as donor, index (donor.categoryId)}
									{@const coverAmount = Math.min(donor.available, shortfall)}
									<Button
										variant={promoteDonor && index === 0 ? 'default' : 'ghost'}
										size="sm"
										disabled={actionDisabled}
										onclick={() => void coverFromDonor(donor.categoryId, coverAmount)}
									>
										<span class="flex w-full items-center justify-between gap-2">
											<span class="min-w-0 truncate">Cover from {donor.name}</span>
											<span
												class={[
													'text-xs tabular-nums',
													!(promoteDonor && index === 0) && 'text-muted-foreground'
												]}
											>
												{formatCents(coverAmount)}
											</span>
										</span>
									</Button>
								{/each}
							</div>
						</ScrollArea>
					</div>
				{/if}
			{:else}
				<div class="flex flex-col gap-1.5">
					{#if needed > 0}
						<Button size="wrap" disabled={actionDisabled} onclick={() => void assignTarget()}>
							Assign {formatCents(needed)}
						</Button>
					{/if}
					<Button
						variant="outline"
						size="sm"
						{disabled}
						onclick={() => {
							popover.current = false;
							onselect(category.id);
						}}
					>
						Inspect category
					</Button>
				</div>
			{/if}

			{#if error}
				<p role="alert" class="text-xs text-destructive">{error}</p>
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>
