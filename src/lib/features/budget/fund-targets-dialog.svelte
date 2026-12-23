<script lang="ts">
	import { getBudgetMonth, type BudgetView } from './budget.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import { formatMonth } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import { firstVisible, mainRegion } from '$lib/shared/focusReturn';
	import { errorLabel } from '$lib/shared/errorLabel';

	type Group = BudgetView['groups'][number];
	const budget = getBudgetMonth();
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
		const { month, today, groupId, name, total, targets } = plan;
		error = '';
		const saved = await dialog.run('save', () =>
			budget.fundTargets({
				month,
				today,
				groupId,
				groupName: name,
				total,
				targets: targets.map(({ categoryId, needed }) => ({ categoryId, needed }))
			})
		);
		if (saved.ok) dialog.dismiss();
		else error = errorLabel(saved.error, 'Fund');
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
			</Dialog.Header>
			<dl class="flex flex-col gap-2 tabular-nums">
				<div class="flex justify-between gap-2 border-b pb-2">
					<dt>Month</dt>
					<dd>{formatMonth(plan.month)}</dd>
				</div>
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
			<Dialog.Footer error={error || (plan.remaining < 0 ? 'Insufficient funds' : '')}>
				<Button disabled={pending || plan.remaining < 0} onclick={fund}>
					{pending ? 'Funding…' : 'Fund targets'}
				</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
