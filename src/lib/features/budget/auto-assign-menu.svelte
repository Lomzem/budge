<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import type { Id } from '$convex/_generated/dataModel';
	import { getBudgetMonth, type BudgetView } from './budget.svelte';
	import { Button, type ButtonSize } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import {
		MAX_PLAN_CHANGES,
		planAutoAssign,
		planNeedsConfirmation,
		type AutoAssignMode
	} from './domain/budgetPlan';
	import { formatCents } from '$lib/shared/domain/money';
	import { firstVisible, mainRegion } from '$lib/shared/focusReturn';

	import ConfirmPlanDialog, {
		commitPlanSnapshot,
		snapshotPlan,
		type PlanSnapshot
	} from './confirm-plan-dialog.svelte';
	import { HeldPerMonth } from './heldPerMonth.svelte';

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
	const editableMonth = () => (disabled ? null : view.month);
	const confirming = new HeldPerMonth<PlanSnapshot | null>(editableMonth, null);
	const menu = new HeldPerMonth(editableMonth, false);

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

	function formatRtaDelta(totalDelta: number) {
		if (totalDelta === 0) return formatCents(0);
		if (totalDelta < 0) return `+${formatCents(-totalDelta)}`;
		return formatCents(-totalDelta);
	}

	function choosePlan(label: string, plan: Plan) {
		if (disabled || plan.changes.length === 0 || plan.exceedsLimit || budget.applyingPlan) return;
		const snapshot = snapshotPlan(view, label, plan);
		if (planNeedsConfirmation(plan)) {
			confirming.current = snapshot;
			return;
		}
		void commitPlanSnapshot(budget, view, snapshot);
	}
</script>

{#snippet planRow(item: { mode: AutoAssignMode; label: string; plan: Plan })}
	<DropdownMenu.Item
		disabled={disabled ||
			item.plan.changes.length === 0 ||
			item.plan.exceedsLimit ||
			budget.applyingPlan}
		onSelect={() => {
			choosePlan(item.label, item.plan);
		}}
	>
		<span class="flex min-w-56 flex-1 items-center justify-between gap-4">
			<span class="flex flex-col">
				<span>{item.label}</span>
				{#if item.plan.exceedsLimit}
					<span class="text-xs text-muted-foreground">
						Select up to {MAX_PLAN_CHANGES} categories
					</span>
				{:else if item.plan.affectedCount > 0}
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

<DropdownMenu.Root bind:open={menu.current}>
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

<ConfirmPlanDialog
	bind:pending={confirming.current}
	{disabled}
	applying={budget.applyingPlan}
	returnFocusFallback={() => firstVisible(['[data-auto-assign-trigger]']) ?? mainRegion()}
	onconfirm={(snapshot) => {
		void commitPlanSnapshot(budget, view, snapshot);
	}}
/>
