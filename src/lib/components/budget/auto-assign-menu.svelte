<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import type { Id } from '$convex/_generated/dataModel';
	import { getBudgetMonth, type BudgetView } from '$lib/budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { planAutoAssign, type AutoAssignMode } from '$lib/domain/budgetPlan';
	import { formatCents } from '$lib/domain/money';

	let {
		view,
		selectedIds
	}: {
		view: BudgetView;
		selectedIds: readonly Id<'categories'>[];
	} = $props();

	const budget = getBudgetMonth();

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

	function apply(
		label: string,
		plan: ReturnType<typeof planAutoAssign<Id<'categories'>, Id<'categoryGroups'>, Id<'accounts'>>>
	) {
		if (plan.changes.length === 0 || budget.applyingPlan) return;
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
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button variant="outline" size="sm" data-auto-assign-trigger {...props}>
				{triggerLabel}
				<ChevronDownIcon aria-hidden="true" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="start">
		{#each primaryPlans as item (item.mode)}
			<DropdownMenu.Item
				disabled={item.plan.changes.length === 0 || budget.applyingPlan}
				onSelect={() => {
					apply(item.label, item.plan);
				}}
			>
				<span class="flex min-w-52 flex-1 items-center justify-between gap-4">
					<span>{item.label}</span>
					<span class="text-xs text-muted-foreground tabular-nums">
						{formatCents(item.plan.totalDelta)}
					</span>
				</span>
			</DropdownMenu.Item>
		{/each}
		<DropdownMenu.Separator />
		{#each resetPlans as item (item.mode)}
			<DropdownMenu.Item
				disabled={item.plan.changes.length === 0 || budget.applyingPlan}
				onSelect={() => {
					apply(item.label, item.plan);
				}}
			>
				<span class="flex min-w-52 flex-1 items-center justify-between gap-4">
					<span>{item.label}</span>
					<span class="text-xs text-muted-foreground tabular-nums">
						{formatCents(item.plan.totalDelta)}
					</span>
				</span>
			</DropdownMenu.Item>
		{/each}
	</DropdownMenu.Content>
</DropdownMenu.Root>
