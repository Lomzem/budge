<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { getBudgetMonth, type BudgetView } from './budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Popover from '$lib/components/ui/popover';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import {
		MAX_PLAN_CHANGES,
		planAutoAssign,
		planNeedsConfirmation,
		planRecoverReadyToAssign
	} from './domain/budgetPlan';
	import { formatCents } from '$lib/shared/domain/money';
	import { firstVisible, mainRegion } from '$lib/shared/focusReturn';

	import ConfirmPlanDialog, {
		commitPlanSnapshot,
		snapshotPlan,
		type PlanSnapshot
	} from './confirm-plan-dialog.svelte';
	import { HeldPerMonth } from './heldPerMonth.svelte';

	let {
		view,
		open = $bindable(false),
		disabled = false,
		onCheckOtherMonth
	}: {
		view: BudgetView;
		open?: boolean;
		disabled?: boolean;
		onCheckOtherMonth: () => void;
	} = $props();

	const budget = getBudgetMonth();
	let popoverContent = $state<HTMLElement | null>(null);
	let error = $state('');
	const editableMonth = () => (disabled ? null : view.month);
	const confirming = new HeldPerMonth<PlanSnapshot | null>(editableMonth, null);
	const deficit = $derived(Math.max(0, -view.readyToAssign.amount));
	const recovery = $derived(planRecoverReadyToAssign(view, deficit));
	const resetPlan = $derived(planAutoAssign(view, 'resetAssigned'));
	const canReset = $derived(resetPlan.changes.length > 0 && resetPlan.totalDelta < 0);
	const previewChanges = $derived(recovery.autoChanges.slice(0, 2));
	const extraChanges = $derived(Math.max(0, recovery.autoChanges.length - previewChanges.length));

	onMount(() => () => {
		open = false;
		queueMicrotask(() => {
			const active = document.activeElement;
			if (active === null || active === document.body || !active.isConnected) {
				(firstVisible(['[data-fix-rta-action]']) ?? mainRegion())?.focus();
			}
		});
	});

	async function restorePopoverFocus(removedIndex: number) {
		await tick();
		if (!open || popoverContent === null || !popoverContent.isConnected) return;
		const active = document.activeElement;
		if (active instanceof HTMLElement && popoverContent.contains(active)) return;
		const takes = [
			...popoverContent.querySelectorAll<HTMLButtonElement>('[data-donor-take]:not([disabled])')
		];
		const next = takes[Math.min(removedIndex, takes.length - 1)] ?? takes[0];
		(
			next ??
			popoverContent.querySelector<HTMLElement>('button:not([disabled]), a[href]') ??
			popoverContent
		).focus();
	}

	async function coverFromFunded() {
		if (
			disabled ||
			recovery.autoChanges.length === 0 ||
			recovery.exceedsLimit ||
			budget.applyingPlan
		)
			return;
		error = '';
		const remaining = recovery.remainingDeficit;
		const availableById = new Map(
			recovery.donors.map((donor) => [donor.categoryId, donor.available])
		);
		const expectedAvailable = recovery.autoChanges.flatMap(({ categoryId }) => {
			const available = availableById.get(categoryId);
			return available === undefined ? [] : [{ categoryId, available }];
		});
		const ok = await budget.applyPlan(
			recovery.autoChanges.map(({ categoryId, after }) => ({ categoryId, amount: after })),
			{
				label: 'Recover Ready to Assign',
				month: view.month,
				expected: recovery.autoChanges.map(({ categoryId, before }) => ({
					categoryId,
					assigned: before
				})),
				expectedAvailable,
				expectedReadyToAssign: view.readyToAssign.amount
			}
		);
		if (ok) {
			if (remaining <= 0) open = false;
		} else {
			error = budget.actionError || "Couldn't recover Ready to Assign.";
		}
	}

	async function takeFromDonor(
		categoryId: BudgetView['hidden'][number]['id'],
		take: number,
		donorIndex: number
	) {
		if (
			disabled ||
			take <= 0 ||
			budget.applyingPlan ||
			budget.assignment(budget.month, categoryId).pending
		)
			return;
		error = '';
		const remaining = deficit - take;
		const ok = await budget.moveToReadyToAssign(categoryId, take, {
			expectedReadyToAssign: view.readyToAssign.amount
		});
		if (ok) {
			if (remaining <= 0) open = false;
			else void restorePopoverFocus(donorIndex);
		} else {
			error = budget.actionError || "Couldn't move money.";
		}
	}

	async function resetAssigned() {
		if (disabled || !canReset || resetPlan.exceedsLimit || budget.applyingPlan) return;
		error = '';
		const snapshot = snapshotPlan(view, 'Reset assigned to $0', resetPlan, true);
		if (planNeedsConfirmation(resetPlan)) {
			open = false;
			confirming.current = snapshot;
			return;
		}
		const ok = await commitPlanSnapshot(budget, view, snapshot);
		if (ok) {
			if (resetPlan.nextReadyToAssign >= 0) open = false;
		} else {
			error = budget.actionError || "Couldn't reset assigned amounts.";
		}
	}
</script>

<Popover.Root
	bind:open
	onOpenChange={(next) => {
		if (next) error = '';
	}}
>
	<Popover.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				{disabled}
				data-fix-rta-action
				class="min-h-8 rounded-sm text-left underline underline-offset-4 disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-11"
			>
				<span class="sm:hidden">Fix {formatCents(-deficit)}</span><span class="hidden sm:inline">
					Fix: assigned {formatCents(deficit)} more than you have
				</span>
			</button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content
		bind:ref={popoverContent}
		align="start"
		onCloseAutoFocus={(event: Event) => {
			if (firstVisible(['[data-fix-rta-action]']) === undefined) {
				event.preventDefault();
				mainRegion()?.focus();
			}
		}}
	>
		<div class="flex flex-col gap-3 p-3">
			<div class="flex items-baseline justify-between gap-2">
				<p class="font-semibold text-destructive">Overassigned {formatCents(deficit)}</p>
			</div>
			{#if recovery.autoChanges.length > 0}
				<div class="flex flex-col gap-1.5">
					<Button
						size="wrap"
						disabled={disabled || recovery.exceedsLimit || budget.applyingPlan}
						onclick={() => void coverFromFunded()}
					>
						Cover from funded categories
					</Button>
					{#if recovery.exceedsLimit}
						<p class="text-xs text-muted-foreground">Over {MAX_PLAN_CHANGES} categories</p>
					{:else}
						<ul class="flex flex-col gap-0.5 text-xs text-muted-foreground tabular-nums">
							{#each previewChanges as change (change.categoryId)}
								<li class="flex justify-between gap-2">
									<span class="min-w-0 truncate">{change.name}</span>
									<span class="shrink-0">{formatCents(change.delta)}</span>
								</li>
							{/each}
							{#if extraChanges > 0}
								<li>+{extraChanges} more</li>
							{/if}
						</ul>
					{/if}
				</div>
			{/if}
			{#if recovery.donors.length > 0}
				<div class="flex flex-col">
					<div class="flex max-h-56 flex-col">
						<ScrollArea>
							<ul class="flex flex-col gap-2 pr-2 pb-2">
								{#each recovery.donors as donor, donorIndex (donor.categoryId)}
									<li class="flex items-center justify-between gap-2 py-0.5 text-sm">
										<div class="min-w-0 flex-1">
											<p class="truncate font-medium">{donor.name}</p>
											<p class="text-xs text-muted-foreground tabular-nums">
												Available {formatCents(donor.available)}
											</p>
										</div>
										<Button
											variant="outline"
											size="xs"
											data-donor-take
											aria-label="Take {formatCents(
												donor.take
											)} from {donor.name} for Ready to Assign"
											disabled={disabled ||
												budget.applyingPlan ||
												budget.assignment(budget.month, donor.categoryId).pending ||
												donor.take <= 0}
											onclick={() => void takeFromDonor(donor.categoryId, donor.take, donorIndex)}
										>
											Take {formatCents(donor.take)}
										</Button>
									</li>
								{/each}
							</ul>
						</ScrollArea>
					</div>
					{#if recovery.donors.length > 4}
						<p class="pt-1 text-xs text-muted-foreground">
							{recovery.donors.length} funded categories
						</p>
					{/if}
				</div>
			{/if}
			{#if recovery.donors.length === 0 && !canReset}
				{#if view.uncategorizedCount > 0}
					<a
						href="{resolve('/transactions')}?category=uncategorized"
						class="text-sm font-medium text-primary underline underline-offset-4"
						onclick={() => {
							open = false;
						}}
					>
						Review {view.uncategorizedCount} uncategorized
					</a>
				{:else}
					<Button
						variant="outline"
						size="sm"
						{disabled}
						onclick={() => {
							open = false;
							onCheckOtherMonth();
						}}
					>
						{budget.canGoBack ? 'Check previous month' : 'Check next month'}
					</Button>
				{/if}
			{/if}
			{#if canReset}
				<div class="flex flex-col gap-1 border-t pt-2">
					<Button
						variant="ghost"
						size="sm"
						disabled={disabled || resetPlan.exceedsLimit || budget.applyingPlan}
						onclick={() => void resetAssigned()}
					>
						Reset assigned to $0
					</Button>
					{#if resetPlan.exceedsLimit}
						<p class="text-xs text-muted-foreground">Over {MAX_PLAN_CHANGES} categories</p>
					{/if}
				</div>
			{/if}
			{#if error}
				<p role="alert" class="text-xs text-destructive">{error}</p>
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>

<ConfirmPlanDialog
	bind:pending={confirming.current}
	{disabled}
	applying={budget.applyingPlan}
	returnFocusFallback={() => firstVisible(['[data-fix-rta-action]']) ?? mainRegion()}
	onconfirm={(snapshot) => {
		void commitPlanSnapshot(budget, view, snapshot);
	}}
/>
