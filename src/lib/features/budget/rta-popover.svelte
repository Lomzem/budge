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
				data-testid="ready-to-assign"
				aria-label="Ready to Assign: {formatCents(ready.amount)}"
				class={[
					'inline-flex items-center gap-1 rounded-sm text-lg leading-none font-bold whitespace-nowrap tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 xs:text-xl sm:text-2xl sm:leading-tight',
					ready.amount < 0 ? 'text-destructive' : 'text-funded'
				]}
			>
				{formatCents(ready.amount)}
				<ChevronDownIcon class="size-4 text-muted-foreground" aria-hidden="true" />
			</button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content align="end">
		<div class="flex flex-col gap-3 p-3">
			<p class="font-semibold">Ready to Assign</p>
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
							Select up to {MAX_PLAN_CHANGES} categories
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
	returnFocusFallback={() => firstVisible(['[data-testid="ready-to-assign"]']) ?? mainRegion()}
	onconfirm={(snapshot) => {
		void commitPlanSnapshot(budget, view, snapshot);
	}}
/>
