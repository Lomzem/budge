<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import type { BudgetView } from '$lib/budget.svelte';
	import { formatDate, monthOf } from '$lib/domain/dates';
	import { formatCents } from '$lib/domain/money';

	let {
		upcoming,
		today,
		hidden,
		compact = false,
		onselect
	}: {
		upcoming: BudgetView['upcoming'];
		today: string;
		hidden: BudgetView['hidden'];
		compact?: boolean;
		onselect: (row: BudgetView['upcoming'][number]) => void;
	} = $props();
	let expanded = $state(false);
	const listId = $props.id();
</script>

{#if upcoming.length > 0}
	<section aria-label="Upcoming" class="flex flex-col gap-3">
		<h2 class="font-medium">
			{#if compact}
				<button
					type="button"
					class="flex min-h-11 w-full items-center justify-between gap-4 rounded-sm text-left"
					aria-expanded={expanded}
					aria-controls={expanded ? listId : undefined}
					onclick={() => (expanded = !expanded)}
				>
					<span>
						Upcoming <span class="font-normal text-muted-foreground">{upcoming.length}</span>
					</span>
					<ChevronDownIcon class={['size-4', expanded && 'rotate-180']} aria-hidden="true" />
				</button>
			{:else}
				Upcoming
			{/if}
		</h2>
		{#if !compact || expanded}
			<div id={listId}>
				<div class="flex items-baseline justify-between gap-3 pb-1 text-xs text-muted-foreground">
					<span>Due</span>
					<span>Target</span>
				</div>
				<ul class="flex flex-col divide-y text-sm">
					{#each upcoming as row (row.id)}
						{@const short = !row.funded && monthOf(row.dueDate) === monthOf(today)}
						<li>
							<button
								type="button"
								data-upcoming-category-id={row.id}
								class="flex min-h-11 w-full flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md px-1 py-2 text-left transition-colors hover:bg-muted/60"
								onclick={() => {
									onselect(row);
								}}
							>
								<time
									datetime={row.dueDate}
									class="w-14 shrink-0 whitespace-nowrap text-muted-foreground tabular-nums"
								>
									{formatDate(row.dueDate, 'day')}
								</time>
								<span class="min-w-0 flex-1">
									<span class="block break-words underline underline-offset-4">{row.name}</span>
									{#if row.overdue}<span class="block text-xs text-warning">
											Overdue
										</span>{:else if short}<span class="block text-xs text-warning">
											Not funded
										</span>{/if}
									{#if hidden.some((category) => category.id === row.id)}
										<span class="block text-xs text-muted-foreground">Hidden</span>
									{/if}
								</span>
								<span class="shrink-0 text-right tabular-nums">
									<span class="sr-only">Target </span>{formatCents(row.amount)}
								</span>
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</section>
{/if}
