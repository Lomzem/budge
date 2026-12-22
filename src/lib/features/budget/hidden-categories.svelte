<script lang="ts">
	import { tick } from 'svelte';

	import type { Id } from '$convex/_generated/dataModel';
	import type { BudgetView } from './budget.svelte';
	import { CategoryActions } from '$lib/features/categories';
	import { Button } from '$lib/components/ui/button';
	import { formatCents } from '$lib/shared/domain/money';
	import { keepRefusalInView } from '$lib/shared/refusalInView';

	interface Member {
		id: Id<'categories'>;
		name: string;
		available: number;
	}

	type HiddenRow =
		| { kind: 'group'; id: Id<'categoryGroups'>; name: string; categories: Member[] }
		| ({ kind: 'category' } & Member);

	let {
		hidden,
		reveal,
		inspect,
		selectedId
	}: {
		inspect: (id: Id<'categories'>) => void;
		selectedId: Id<'categories'> | null;
		hidden: BudgetView['hidden'];
		reveal: (id: Id<'categories'>) => void;
	} = $props();

	const actions = new CategoryActions();

	const availableOf = $derived(
		new Map(hidden.map((category) => [category.id, category.available]))
	);

	const rows = $derived(
		actions.groups.flatMap((group): HiddenRow[] => {
			if (group.hidden)
				return [
					{
						kind: 'group',
						id: group._id,
						name: group.name,
						categories: group.categories.map((category) => ({
							id: category._id,
							name: category.name,
							available: availableOf.get(category._id) ?? 0
						}))
					}
				];
			return group.categories
				.filter((category) => category.hidden)
				.map((category) => ({
					kind: 'category',
					id: category._id,
					name: category.name,
					available: availableOf.get(category._id) ?? 0
				}));
		})
	);

	async function show(row: HiddenRow) {
		const shown =
			row.kind === 'group'
				? await actions.setGroupHidden(row.id, false)
				: await actions.setHidden(row.id, false);
		if (!shown) return;
		if (row.kind === 'category') reveal(row.id);
		await tick();
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		const restored = row.kind === 'group' ? 'data-group-id' : 'data-category-id';
		[...document.querySelectorAll<HTMLElement>(`[${restored}="${row.id}"]`)]
			.find((element) => element.checkVisibility())
			?.focus();
	}
</script>

{#snippet name(member: Member)}
	<button
		type="button"
		class="min-h-11 min-w-0 flex-1 rounded-sm text-left break-words underline-offset-4 hover:underline active:bg-pressed"
		aria-label="Inspect {member.name}"
		aria-expanded={selectedId === member.id}
		aria-controls={selectedId === member.id ? 'category-inspector' : undefined}
		data-hidden-category-id={member.id}
		onclick={() => {
			inspect(member.id);
		}}
	>
		{member.name}
	</button>
{/snippet}

{#snippet balance(available: number)}
	<span class={['ml-auto shrink-0 tabular-nums', available < 0 && 'text-destructive']}>
		<span class="sr-only">{available < 0 ? 'Overspent' : 'Available'}</span>
		{formatCents(available)}
	</span>
{/snippet}

{#snippet members(categories: readonly Member[])}
	<ul class="flex basis-full flex-col pb-1 pl-4 text-sm text-muted-foreground">
		{#each categories as member (member.id)}
			<li class="flex items-center gap-4">
				{@render name(member)}
				{@render balance(member.available)}
			</li>
		{/each}
	</ul>
{/snippet}

{#if rows.length > 0}
	<section aria-label="Hidden" class="flex max-w-md flex-col gap-2">
		<div class="flex justify-between gap-4 text-sm font-semibold text-muted-foreground">
			<span>Hidden</span>
			<span class="tabular-nums">{rows.length}</span>
		</div>
		<ul class="flex flex-col divide-y rounded-lg border bg-card">
			{#each rows as row (row.id)}
				<li class="flex min-h-11 flex-wrap items-center gap-x-4 px-4 py-1.5">
					{#if row.kind === 'group'}
						<span class="min-w-0 grow font-semibold break-words">{row.name}</span>
					{:else}
						{@render name(row)}
						{@render balance(row.available)}
					{/if}
					<Button
						variant="ghost"
						size="sm"
						aria-label="Show {row.name}"
						onclick={() => {
							void show(row);
						}}
					>
						Show
					</Button>
					{#if row.kind === 'group' && row.categories.length > 0}
						{@render members(row.categories)}
					{/if}
					{#if actions.failure !== null && actions.failure.id === row.id}
						<p
							role="alert"
							class="basis-full pb-1 text-sm text-destructive"
							{@attach keepRefusalInView}
						>
							{actions.failure.message}
						</p>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}
