<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import type { Id } from '$convex/_generated/dataModel';
	import { getBudgetMonth, type BudgetView } from '$lib/budget.svelte';
	import { Button, type ButtonSize } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { planAutoAssign, type AutoAssignMode } from '$lib/domain/budgetPlan';
	import { formatCents } from '$lib/domain/money';
	import { firstVisible, mainRegion } from '$lib/focusReturn';

	type Plan = ReturnType<
		typeof planAutoAssign<Id<'categories'>, Id<'categoryGroups'>, Id<'accounts'>>
	>;

	let {
		view,
		selectedIds,
		disabled = false,
		size = 'sm'
	}: {
		view: BudgetView;
		selectedIds: readonly Id<'categories'>[];
		disabled?: boolean;
		size?: ButtonSize;
	} = $props();

	const budget = getBudgetMonth();
	let menuOpen = $state(false);
	let confirming = $state<{ label: string; plan: Plan } | null>(null);

	$effect(() => {
		if (!disabled) return;
		menuOpen = false;
		confirming = null;
	});

	interface ModeEntry {
		readonly mode: AutoAssignMode;
		readonly label: string;
	}

	const primaryModes = $derived.by((): ModeEntry[] => [
		{ mode: 'underfunded', label: 'Underfunded' },
		...(view.overspent.length > 0
			? [{ mode: 'coverOverspent' as const, label: 'Cover overspending' }]
			: []),
		{ mode: 'assignedLastMonth', label: 'Assigned last month' },
		{ mode: 'spentLastMonth', label: 'Spent last month' },
		{ mode: 'averageAssigned', label: 'Average assigned' },
		{ mode: 'averageSpent', label: 'Average spent' },
		{ mode: 'reduceOverfunding', label: 'Reduce overfunding' }
	]);

	const resetModes: readonly ModeEntry[] = [
		{ mode: 'resetAssigned', label: 'Reset assigned to $0' },
		{ mode: 'resetAvailable', label: 'Reset available to $0' }
	];

	const scope = $derived(selectedIds.length > 0 ? selectedIds : undefined);
	const scopeLabel = $derived.by(() => {
		if (selectedIds.length === 0) return 'All categories';
		if (selectedIds.length === 1) return '1 selected category';
		return `${String(selectedIds.length)} selected categories`;
	});
	const triggerLabel = $derived(
		selectedIds.length > 0 ? `Auto-Assign (${String(selectedIds.length)} selected)` : 'Auto-Assign'
	);

	const primaryPlans = $derived(
		primaryModes.map((entry) => ({ ...entry, plan: planAutoAssign(view, entry.mode, scope) }))
	);
	const resetPlans = $derived(
		resetModes.map((entry) => ({ ...entry, plan: planAutoAssign(view, entry.mode, scope) }))
	);

	const AVAILABILITY_MODES = new Set<AutoAssignMode>([
		'underfunded',
		'coverOverspent',
		'reduceOverfunding',
		'resetAvailable'
	]);

	function formatRtaDelta(totalDelta: number) {
		if (totalDelta === 0) return formatCents(0);
		if (totalDelta < 0) return `+${formatCents(-totalDelta)}`;
		return formatCents(-totalDelta);
	}

	function needsConfirmation(plan: Plan) {
		return (plan.nextReadyToAssign < 0 && plan.totalDelta > 0) || plan.createsOverspendingCount > 0;
	}

	function commitPlan(label: string, plan: Plan) {
		if (disabled || plan.changes.length === 0 || budget.applyingPlan) return;
		const changes = plan.changes.map(({ categoryId, after }) => ({ categoryId, amount: after }));
		const expected = plan.changes.map(({ categoryId, before }) => ({
			categoryId,
			assigned: before
		}));
		let expectedAvailable: { categoryId: Id<'categories'>; available: number }[] | undefined;
		if (AVAILABILITY_MODES.has(plan.mode)) {
			const availableById = new Map(
				view.groups.flatMap((group) => group.categories.map((row) => [row.id, row.available]))
			);
			expectedAvailable = plan.changes.flatMap(({ categoryId }) => {
				const available = availableById.get(categoryId);
				return available === undefined ? [] : [{ categoryId, available }];
			});
		}
		void budget.applyPlan(changes, {
			label,
			month: view.month,
			expected,
			...(expectedAvailable === undefined ? {} : { expectedAvailable })
		});
	}

	function choosePlan(label: string, plan: Plan) {
		if (disabled || plan.changes.length === 0 || budget.applyingPlan) return;
		if (needsConfirmation(plan)) {
			confirming = { label, plan };
			return;
		}
		commitPlan(label, plan);
	}

	function confirmApply() {
		if (!confirming || disabled || budget.applyingPlan) return;
		const pending = confirming;
		confirming = null;
		commitPlan(pending.label, pending.plan);
	}
</script>

{#snippet planRow(item: { mode: AutoAssignMode; label: string; plan: Plan })}
	<DropdownMenu.Item
		disabled={disabled || item.plan.changes.length === 0 || budget.applyingPlan}
		onSelect={() => {
			choosePlan(item.label, item.plan);
		}}
	>
		<span class="flex min-w-56 flex-1 items-center justify-between gap-4">
			<span class="flex flex-col">
				<span>{item.label}</span>
				{#if item.plan.affectedCount > 0}
					<span class="text-xs text-muted-foreground">
						{item.plan.affectedCount}
						{item.plan.affectedCount === 1 ? 'category' : 'categories'}
					</span>
				{/if}
			</span>
			<span class="text-xs text-muted-foreground tabular-nums">
				{formatRtaDelta(item.plan.totalDelta)}
			</span>
		</span>
	</DropdownMenu.Item>
{/snippet}

<DropdownMenu.Root bind:open={menuOpen}>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button variant="outline" {size} {disabled} data-auto-assign-trigger {...props}>
				{triggerLabel}
				<ChevronDownIcon aria-hidden="true" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="start">
		<DropdownMenu.Label>{scopeLabel}</DropdownMenu.Label>
		<DropdownMenu.Separator />
		{#each primaryPlans as item (item.mode)}
			{@render planRow(item)}
		{/each}
		<DropdownMenu.Separator />
		{#each resetPlans as item (item.mode)}
			{@render planRow(item)}
		{/each}
	</DropdownMenu.Content>
</DropdownMenu.Root>

<Dialog.Root
	bind:open={
		() => confirming !== null,
		(open) => {
			if (!open) confirming = null;
		}
	}
>
	<Dialog.Content
		returnFocus={{ fallback: () => firstVisible(['[data-auto-assign-trigger]']) ?? mainRegion() }}
	>
		{#if confirming}
			<Dialog.Header>
				<Dialog.Title>{confirming.label}?</Dialog.Title>
			</Dialog.Header>
			<dl class="flex flex-col gap-2 text-sm tabular-nums">
				<div class="flex justify-between gap-4">
					<dt class="text-muted-foreground">Categories</dt>
					<dd>{confirming.plan.affectedCount}</dd>
				</div>
				<div class="flex justify-between gap-4">
					<dt class="text-muted-foreground">Ready to Assign after</dt>
					<dd class={confirming.plan.nextReadyToAssign < 0 ? 'font-semibold text-destructive' : ''}>
						{formatCents(confirming.plan.nextReadyToAssign)}
					</dd>
				</div>
				{#if confirming.plan.createsOverspendingCount > 0}
					<div class="flex justify-between gap-4">
						<dt class="text-muted-foreground">Newly overspent</dt>
						<dd class="font-semibold text-destructive">
							{confirming.plan.createsOverspendingCount}
						</dd>
					</div>
				{/if}
			</dl>
			<Dialog.Footer>
				<Button
					variant="outline"
					disabled={budget.applyingPlan}
					onclick={() => {
						confirming = null;
					}}
				>
					Cancel
				</Button>
				<Button disabled={disabled || budget.applyingPlan} onclick={confirmApply}>Apply</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
