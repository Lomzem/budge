<script lang="ts">
	import { getBudgetMonth, type BudgetView } from '$lib/budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Popover from '$lib/components/ui/popover';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { planAutoAssign, planRecoverReadyToAssign } from '$lib/domain/budgetPlan';
	import { formatCents } from '$lib/domain/money';

	let {
		view,
		open = $bindable(false)
	}: {
		view: BudgetView;
		open?: boolean;
	} = $props();

	const budget = getBudgetMonth();
	const deficit = $derived(Math.max(0, -view.readyToAssign.amount));
	const recovery = $derived(planRecoverReadyToAssign(view, deficit));
	const resetPlan = $derived(planAutoAssign(view, 'resetAssigned'));
	const canReset = $derived(
		view.readyToAssign.breakdown.assignedThisMonth > 0 && resetPlan.changes.length > 0
	);

	async function coverFromFunded() {
		if (recovery.autoChanges.length === 0 || budget.applyingPlan) return;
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
				expectedAvailable
			}
		);
		if (ok) open = false;
	}

	async function takeFromDonor(categoryId: BudgetView['hidden'][number]['id'], take: number) {
		if (take <= 0 || budget.applyingPlan) return;
		const ok = await budget.moveToReadyToAssign(categoryId, take);
		if (ok && take >= deficit) open = false;
	}

	async function resetAssigned() {
		if (!canReset || budget.applyingPlan) return;
		const ok = await budget.applyPlan(
			resetPlan.changes.map(({ categoryId, after }) => ({ categoryId, amount: after })),
			{
				label: 'Reset assigned to $0',
				month: view.month,
				expected: resetPlan.changes.map(({ categoryId, before }) => ({
					categoryId,
					assigned: before
				}))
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
				data-fix-rta-action
				class="min-h-8 rounded-sm text-left underline underline-offset-4 pointer-coarse:min-h-11"
			>
				<span class="sm:hidden">Fix {formatCents(-deficit)}</span><span class="hidden sm:inline">
					Assigned {formatCents(deficit)} more than you have
				</span>
			</button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content align="start">
		<div class="flex flex-col gap-3 p-3">
			<div class="flex items-baseline justify-between gap-2">
				<p class="font-semibold text-destructive">Overassigned {formatCents(deficit)}</p>
			</div>
			{#if recovery.autoChanges.length > 0}
				<Button size="wrap" disabled={budget.applyingPlan} onclick={() => void coverFromFunded()}>
					Cover from funded categories
				</Button>
			{/if}
			{#if recovery.donors.length > 0}
				<div class="flex max-h-48 flex-col">
					<ScrollArea>
						<ul class="flex flex-col gap-1.5 pr-2">
							{#each recovery.donors as donor (donor.categoryId)}
								{@const take = Math.min(donor.available, deficit)}
								<li class="flex items-center justify-between gap-2 text-sm">
									<span class="min-w-0 truncate">{donor.name}</span>
									<Button
										variant="outline"
										size="xs"
										disabled={budget.applyingPlan || take <= 0}
										onclick={() => void takeFromDonor(donor.categoryId, take)}
									>
										Take {formatCents(take)}
									</Button>
								</li>
							{/each}
						</ul>
					</ScrollArea>
				</div>
			{/if}
			{#if canReset}
				<div class="border-t pt-2">
					<Button
						variant="ghost"
						size="sm"
						disabled={budget.applyingPlan}
						onclick={() => void resetAssigned()}
					>
						Reset assigned to $0
					</Button>
				</div>
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>
