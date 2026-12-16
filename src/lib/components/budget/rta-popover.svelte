<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import { getBudgetMonth, type BudgetView } from '$lib/budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Popover from '$lib/components/ui/popover';
	import { planAutoAssign } from '$lib/domain/budgetPlan';
	import { formatCents } from '$lib/domain/money';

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
	let open = $state(false);
	const ready = $derived(view.readyToAssign);
	const breakdown = $derived(ready.breakdown);
	const underfunded = $derived(planAutoAssign(view, 'underfunded'));

	$effect(() => {
		if (disabled && open) open = false;
	});

	async function assignUnderfunded() {
		if (disabled || underfunded.changes.length === 0 || budget.applyingPlan) return;
		const availableById = new Map(
			view.groups.flatMap((group) => group.categories.map((row) => [row.id, row.available]))
		);
		const expectedAvailable = underfunded.changes.flatMap(({ categoryId }) => {
			const available = availableById.get(categoryId);
			return available === undefined ? [] : [{ categoryId, available }];
		});
		const ok = await budget.applyPlan(
			underfunded.changes.map(({ categoryId, after }) => ({ categoryId, amount: after })),
			{
				label: 'Auto-Assign underfunded',
				month: view.month,
				expected: underfunded.changes.map(({ categoryId, before }) => ({
					categoryId,
					assigned: before
				})),
				expectedAvailable
			}
		);
		if (ok) open = false;
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger>
		{#snippet child({ props })}
			<button
				{...props}
				type="button"
				{disabled}
				data-testid="ready-to-assign"
				aria-label="Ready to Assign: {formatCents(ready.amount)}"
				class={[
					'inline-flex items-center gap-1 rounded-sm text-xl leading-tight font-bold whitespace-nowrap tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 sm:text-2xl',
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
						open = false;
						onfix();
					}}
				>
					Fix {formatCents(ready.amount)}
				</Button>
			{:else if ready.amount > 0 && underfunded.totalDelta > 0}
				<Button
					size="wrap"
					disabled={disabled || budget.applyingPlan}
					onclick={() => void assignUnderfunded()}
				>
					Auto-Assign underfunded ({formatCents(underfunded.totalDelta)})
				</Button>
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>
