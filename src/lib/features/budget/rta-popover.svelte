<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import { getBudgetMonth, type BudgetView } from './budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Popover from '$lib/components/ui/popover';
	import { MAX_PLAN_CHANGES, planAutoAssign, planNeedsConfirmation } from './domain/budgetPlan';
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
		onfix,
		disabled = false
	}: {
		view: BudgetView;
		onfix: () => void;
		disabled?: boolean;
	} = $props();

	const budget = getBudgetMonth();
	const editableMonth = () => (disabled ? null : view.month);
	const confirming = new HeldPerMonth<PlanSnapshot | null>(editableMonth, null);
	const popover = new HeldPerMonth(editableMonth, false);
	const ready = $derived(view.readyToAssign);
	const breakdown = $derived(ready.breakdown);
	const underfunded = $derived(planAutoAssign(view, 'underfunded'));

	async function assignUnderfunded() {
		if (
			disabled ||
			underfunded.changes.length === 0 ||
			underfunded.exceedsLimit ||
			budget.applyingPlan
		)
			return;
		const snapshot = snapshotPlan(view, 'Auto-Assign underfunded', underfunded, true);
		if (planNeedsConfirmation(underfunded)) {
			popover.current = false;
			confirming.current = snapshot;
			return;
		}
		const ok = await commitPlanSnapshot(budget, view, snapshot);
		if (ok) popover.current = false;
	}
</script>

<Popover.Root bind:open={popover.current}>
	<Popover.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				{disabled}
				data-ready-to-assign
				aria-label="Ready to Assign: {formatCents(ready.amount)}"
				class="group/ready flex flex-col items-start justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 max-sm:min-h-11 sm:items-end pointer-coarse:min-h-11"
			>
				<span class="text-xs font-medium text-muted-foreground max-sm:leading-4 sm:text-sm">
					Ready to Assign
				</span>
				<span
					class={[
						'flex items-center gap-1 text-lg leading-tight font-bold whitespace-nowrap underline-offset-4 group-hover/ready:underline sm:text-2xl',
						ready.amount < 0 ? 'text-destructive' : 'text-funded'
					]}
				>
					<span data-testid="ready-to-assign">{formatCents(ready.amount)}</span>
					<ChevronDownIcon class="size-4 text-muted-foreground max-xs:hidden" aria-hidden="true" />
				</span>
			</button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content align="end" aria-label="Ready to Assign">
		<div class="flex flex-col gap-3 p-3">
			<dl class="flex flex-col gap-1.5 text-sm tabular-nums">
				<div class="flex justify-between gap-4">
					<dt class="text-muted-foreground">Income</dt>
					<dd>{formatCents(breakdown.income)}</dd>
				</div>
				{#if breakdown.uncategorized !== 0}
					<div class="flex justify-between gap-4">
						<dt class="text-muted-foreground">Uncategorized</dt>
						<dd>{formatCents(breakdown.uncategorized)}</dd>
					</div>
				{/if}
				<div class="flex justify-between gap-4">
					<dt class="text-muted-foreground">Assigned this month</dt>
					<dd>{formatCents(-breakdown.assignedThisMonth)}</dd>
				</div>
				{#if breakdown.assignedOtherMonths !== 0}
					<div class="flex justify-between gap-4">
						<dt class="text-muted-foreground">Assigned other months</dt>
						<dd>{formatCents(-breakdown.assignedOtherMonths)}</dd>
					</div>
				{/if}
				{#if breakdown.futureIncomeExcluded !== 0}
					<div class="flex justify-between gap-4">
						<dt class="text-muted-foreground">Future income excluded</dt>
						<dd>{formatCents(-breakdown.futureIncomeExcluded)}</dd>
					</div>
				{/if}
				<div class="flex justify-between gap-4 border-t pt-1.5 font-semibold">
					<dt>Ready to Assign</dt>
					<dd class={ready.amount < 0 ? 'text-destructive' : 'text-funded'}>
						{formatCents(ready.amount)}
					</dd>
				</div>
			</dl>
			{#if ready.amount < 0}
				<Button
					variant="destructive"
					size="sm"
					{disabled}
					onclick={() => {
						popover.current = false;
						onfix();
					}}
				>
					Fix {formatCents(ready.amount)}
				</Button>
			{:else if ready.amount > 0 && underfunded.totalDelta > 0}
				<div class="flex flex-col gap-1">
					<Button
						size="wrap"
						disabled={disabled || underfunded.exceedsLimit || budget.applyingPlan}
						onclick={() => void assignUnderfunded()}
					>
						Auto-Assign underfunded ({formatCents(underfunded.totalDelta)})
					</Button>
					{#if underfunded.exceedsLimit}
						<p class="text-xs text-muted-foreground">
							Limit: {MAX_PLAN_CHANGES} Categories
						</p>
					{/if}
				</div>
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>

<ConfirmPlanDialog
	bind:pending={confirming.current}
	{disabled}
	applying={budget.applyingPlan}
	returnFocusFallback={() => firstVisible(['[data-ready-to-assign]']) ?? mainRegion()}
	onconfirm={(snapshot) => {
		void commitPlanSnapshot(budget, view, snapshot);
	}}
/>
