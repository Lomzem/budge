<script lang="ts" module>
	import type { Id } from '$convex/_generated/dataModel';
	import type { BudgetMonth, BudgetView } from './budget.svelte';
	import type { AutoAssignMode, AutoAssignPlan } from './domain/budgetPlan';

	export interface PlanSnapshot {
		readonly month: string;
		readonly label: string;
		readonly plan: AutoAssignPlan<Id<'categories'>>;
		readonly expectedReadyToAssign: number;
		readonly expectedAvailable?: readonly { categoryId: Id<'categories'>; available: number }[];
	}

	const AVAILABILITY_MODES = new Set<AutoAssignMode>([
		'underfunded',
		'coverOverspent',
		'reduceOverfunding',
		'resetAvailable'
	]);

	export function snapshotPlan(
		view: BudgetView,
		label: string,
		plan: AutoAssignPlan<Id<'categories'>>,
		requireAvailable = false
	): PlanSnapshot {
		let expectedAvailable: { categoryId: Id<'categories'>; available: number }[] | undefined;
		const hasReduction = plan.changes.some((change) => change.delta < 0);
		if (
			requireAvailable ||
			AVAILABILITY_MODES.has(plan.mode) ||
			plan.createsOverspendingCount > 0 ||
			hasReduction
		) {
			const availableById = new Map(
				view.groups.flatMap((group) => group.categories.map((row) => [row.id, row.available]))
			);
			expectedAvailable = plan.changes.flatMap(({ categoryId }) => {
				const available = availableById.get(categoryId);
				return available === undefined ? [] : [{ categoryId, available }];
			});
		}
		return {
			month: view.month,
			label,
			plan,
			expectedReadyToAssign: view.readyToAssign.amount,
			...(expectedAvailable === undefined ? {} : { expectedAvailable })
		};
	}

	export async function commitPlanSnapshot(
		budget: BudgetMonth,
		view: BudgetView,
		snapshot: PlanSnapshot
	): Promise<boolean> {
		if (
			view.month !== snapshot.month ||
			snapshot.plan.changes.length === 0 ||
			snapshot.plan.exceedsLimit ||
			budget.applyingPlan
		) {
			return false;
		}
		return await budget.applyPlan(
			snapshot.plan.changes.map(({ categoryId, after }) => ({ categoryId, amount: after })),
			{
				label: snapshot.label,
				month: snapshot.month,
				expected: snapshot.plan.changes.map(({ categoryId, before }) => ({
					categoryId,
					assigned: before
				})),
				expectedReadyToAssign: snapshot.expectedReadyToAssign,
				...(snapshot.expectedAvailable === undefined
					? {}
					: { expectedAvailable: snapshot.expectedAvailable })
			}
		);
	}
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { formatCents } from '$lib/shared/domain/money';
	import { mainRegion, type FocusDestination } from '$lib/shared/focusReturn';

	let {
		pending = $bindable<PlanSnapshot | null>(null),
		currentMonth,
		disabled = false,
		applying = false,
		returnFocusFallback = mainRegion,
		onconfirm
	}: {
		pending: PlanSnapshot | null;
		currentMonth: string;
		disabled?: boolean;
		applying?: boolean;
		returnFocusFallback?: FocusDestination;
		onconfirm: (snapshot: PlanSnapshot) => void;
	} = $props();

	$effect(() => {
		if (pending !== null && (disabled || currentMonth !== pending.month)) pending = null;
	});

	function confirm() {
		if (pending === null || disabled || applying) return;
		const snapshot = pending;
		pending = null;
		if (currentMonth !== snapshot.month) return;
		onconfirm(snapshot);
	}
</script>

<Dialog.Root
	bind:open={
		() => pending !== null,
		(open) => {
			if (!open) pending = null;
		}
	}
>
	<Dialog.Content returnFocus={{ fallback: returnFocusFallback }}>
		{#if pending}
			<Dialog.Header>
				<Dialog.Title>{pending.label}?</Dialog.Title>
			</Dialog.Header>
			<dl class="flex flex-col gap-2 text-sm tabular-nums">
				<div class="flex justify-between gap-4">
					<dt class="text-muted-foreground">Categories</dt>
					<dd>{pending.plan.affectedCount}</dd>
				</div>
				<div class="flex justify-between gap-4">
					<dt class="text-muted-foreground">Ready to Assign after</dt>
					<dd class={pending.plan.nextReadyToAssign < 0 ? 'font-semibold text-destructive' : ''}>
						{formatCents(pending.plan.nextReadyToAssign)}
					</dd>
				</div>
				{#if pending.plan.createsOverspendingCount > 0}
					<div class="flex justify-between gap-4">
						<dt class="text-muted-foreground">New or increased overspending</dt>
						<dd class="font-semibold text-destructive">
							{pending.plan.createsOverspendingCount}
						</dd>
					</div>
				{/if}
			</dl>
			<Dialog.Footer>
				<Button
					variant="outline"
					disabled={applying}
					onclick={() => {
						pending = null;
					}}
				>
					Cancel
				</Button>
				<Button disabled={disabled || applying} onclick={confirm}>Apply</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
