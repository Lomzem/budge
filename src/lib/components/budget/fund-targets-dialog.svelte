<script lang="ts">
	import { useMutation } from 'convex-svelte';
	import { api } from '$convex/_generated/api';
	import { getBudgetMonth, type BudgetView } from '$lib/budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { DialogSession } from '$lib/dialogSession.svelte';
	import { formatMonth } from '$lib/domain/dates';
	import { formatCents } from '$lib/domain/money';
	import { firstVisible, mainRegion } from '$lib/focusReturn';

	type Group = BudgetView['groups'][number];
	const budget = getBudgetMonth();
	const fundTargets = useMutation(api.budget.fundTargets);
	const dialog = new DialogSession<ReturnType<typeof preview>>();
	let opener = '';
	let error = $state('');
	const plan = $derived(dialog.current);
	const pending = $derived(dialog.pending('save'));

	function preview(group: Group, view: BudgetView) {
		const targets = group.categories.flatMap(({ id, name, target }) =>
			target && target.needed > 0 ? [{ categoryId: id, name, needed: target.needed }] : []
		);
		const total = targets.reduce((sum, target) => sum + target.needed, 0);
		return {
			groupId: group.id,
			name: group.name,
			month: view.month,
			today: budget.today,
			targets,
			total,
			remaining: view.readyToAssign.amount - total
		};
	}

	export function review(group: Group) {
		if (!budget.view || pending) return;
		opener = `[data-group-id="${group.id}"]`;
		error = '';
		dialog.open(preview(group, budget.view));
	}

	async function fund() {
		if (!plan || pending || plan.remaining < 0) return;
		const { month, today, groupId, total, targets } = plan;
		error = '';
		const saved = await dialog.run('save', () =>
			fundTargets({
				month,
				today,
				groupId,
				expectedTotalCents: total,
				expectedTargets: targets.map(({ categoryId, needed }) => ({ categoryId, needed }))
			})
		);
		if (saved.ok) dialog.dismiss();
		else error = saved.error?.message ?? "Couldn't fund targets. Review the group and try again.";
	}
</script>

<Dialog.Root
	bind:open={
		() => plan !== null,
		(open) => {
			if (!open && !pending) dialog.dismiss();
		}
	}
>
	<Dialog.Content
		showCloseButton={!pending}
		returnFocus={{ fallback: () => firstVisible([opener]) ?? mainRegion() }}
	>
		{#if plan}
			<Dialog.Header>
				<Dialog.Title>Fund targets in {plan.name}</Dialog.Title>
				<p>{formatMonth(plan.month)}</p>
			</Dialog.Header>
			<dl class="flex flex-col gap-2 tabular-nums">
				{#each plan.targets as target (target.categoryId)}
					<div class="flex flex-wrap justify-between gap-x-3">
						<dt class="min-w-0 break-words">{target.name}</dt>
						<dd class="ml-auto">{formatCents(target.needed)}</dd>
					</div>
				{/each}
				<div class="flex justify-between gap-2 border-t pt-2 font-semibold">
					<dt>Total</dt>
					<dd>{formatCents(plan.total)}</dd>
				</div>
				<div
					class={[
						'flex flex-wrap justify-between gap-x-2',
						plan.remaining < 0 && 'text-destructive'
					]}
				>
					<dt>Ready to Assign after funding</dt>
					<dd class="ml-auto">{formatCents(plan.remaining)}</dd>
				</div>
			</dl>
			<Dialog.Footer
				error={error || (plan.remaining < 0 ? 'Not enough money in Ready to Assign.' : '')}
			>
				<Button disabled={pending || plan.remaining < 0} onclick={fund}>
					{pending ? 'Funding…' : 'Fund targets'}
				</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
