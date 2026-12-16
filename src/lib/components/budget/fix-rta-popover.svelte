<script lang="ts">
	import { resolve } from '$app/paths';
	import { getBudgetMonth, type BudgetView } from '$lib/budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Popover from '$lib/components/ui/popover';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { planAutoAssign, planRecoverReadyToAssign } from '$lib/domain/budgetPlan';
	import { formatCents } from '$lib/domain/money';

	let {
		view,
		open = $bindable(false),
		disabled = false
	}: {
		view: BudgetView;
		open?: boolean;
		disabled?: boolean;
	} = $props();

	const budget = getBudgetMonth();
	const deficit = $derived(Math.max(0, -view.readyToAssign.amount));
	const recovery = $derived(planRecoverReadyToAssign(view, deficit));
	const resetPlan = $derived(planAutoAssign(view, 'resetAssigned'));
	const canReset = $derived(
		view.readyToAssign.breakdown.assignedThisMonth > 0 && resetPlan.changes.length > 0
	);
	const previewChanges = $derived(recovery.autoChanges.slice(0, 2));
	const extraChanges = $derived(Math.max(0, recovery.autoChanges.length - previewChanges.length));

	$effect(() => {
		if (disabled && open) open = false;
	});

	async function coverFromFunded() {
		if (disabled || recovery.autoChanges.length === 0 || budget.applyingPlan) return;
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
				expectedAvailable
			}
		);
		if (ok && remaining <= 0) open = false;
	}

	async function takeFromDonor(categoryId: BudgetView['hidden'][number]['id'], take: number) {
		if (disabled || take <= 0 || budget.applyingPlan) return;
		const remaining = deficit - take;
		const ok = await budget.moveToReadyToAssign(categoryId, take);
		if (ok && remaining <= 0) open = false;
	}

	async function resetAssigned() {
		if (disabled || !canReset || budget.applyingPlan) return;
		const nextRta = resetPlan.nextReadyToAssign;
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
		if (ok && nextRta >= 0) open = false;
	}
</script>

<Popover.Root bind:open>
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
	<Popover.Content align="start">
		<div class="flex flex-col gap-3 p-3">
			<div class="flex items-baseline justify-between gap-2">
				<p class="font-semibold text-destructive">Overassigned {formatCents(deficit)}</p>
			</div>
			{#if recovery.autoChanges.length > 0}
				<div class="flex flex-col gap-1.5">
					<Button
						size="wrap"
						disabled={disabled || budget.applyingPlan}
						onclick={() => void coverFromFunded()}
					>
						Cover from funded categories
					</Button>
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
				</div>
			{/if}
			{#if recovery.donors.length > 0}
				<div class="flex max-h-60 flex-col">
					<ScrollArea>
						<ul class="flex flex-col gap-1.5 pr-2 pb-2">
							{#each recovery.donors as donor (donor.categoryId)}
								{@const take = Math.min(donor.available, deficit)}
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
										disabled={disabled || budget.applyingPlan || take <= 0}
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
					<p class="text-sm text-warning">Check other months</p>
				{/if}
			{/if}
			{#if canReset}
				<div class="border-t pt-2">
					<Button
						variant="ghost"
						size="sm"
						disabled={disabled || budget.applyingPlan}
						onclick={() => void resetAssigned()}
					>
						Reset assigned to $0
					</Button>
				</div>
			{/if}
		</div>
	</Popover.Content>
</Popover.Root>
