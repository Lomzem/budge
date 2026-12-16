<script lang="ts">
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { tick } from 'svelte';

	import type { Id } from '$convex/_generated/dataModel';
	import type { BudgetView } from '$lib/budget.svelte';
	import { CategoryActions } from '$lib/categoryActions.svelte';
	import DeleteCategoryDialog from '$lib/components/categories/delete-category-dialog.svelte';
	import DeleteGroupDialog from '$lib/components/categories/delete-group-dialog.svelte';
	import InlineName from '$lib/components/categories/inline-name.svelte';
	import type { ManagedGroup } from '$lib/components/categories/types';
	import { categoryMenu } from '$lib/components/menu/category-menu';
	import MenuEntries from '$lib/components/menu/menu-entries.svelte';
	import type { MenuEntry } from '$lib/components/menu/types';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as ContextMenu from '$lib/components/ui/context-menu';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import * as Table from '$lib/components/ui/table';
	import { neededOf } from '$lib/domain/budget';
	import { formatCents } from '$lib/domain/money';
	import { firstVisible, mainRegion } from '$lib/focusReturn';
	import { keepRefusalInView } from '$lib/refusalInView';
	import { clickedTheRow } from '$lib/rowClick';

	import ActivityLink from './activity-link.svelte';
	import AvailablePopover from './available-popover.svelte';
	import FundTargetsDialog from './fund-targets-dialog.svelte';
	import AssignNeededButton from './assign-needed-button.svelte';
	import AssignedInput from './assigned-input.svelte';
	import { availableStatus } from './status';
	import TargetBar from './target-bar.svelte';

	type Group = BudgetView['groups'][number];
	type CategoryBudget = Group['categories'][number];

	let {
		view,
		groups,
		month,
		selectedId,
		checkedIds,
		collapsed,
		onselect,
		onwaiting,
		ontoggle,
		ontoggleCheck,
		ontoggleGroupCheck,
		onadd
	}: {
		view: BudgetView;
		groups: BudgetView['groups'];
		month: string;

		selectedId: Id<'categories'> | null;
		checkedIds: ReadonlySet<Id<'categories'>>;

		collapsed: ReadonlySet<Id<'categoryGroups'>>;

		onwaiting: (id: Id<'categories'>) => void;
		onselect: (id: Id<'categories'>) => void;

		ontoggle: (id: Id<'categoryGroups'>) => void;
		ontoggleCheck: (id: Id<'categories'>) => void;
		ontoggleGroupCheck: (group: Group) => void;

		onadd: (group: { id: Id<'categoryGroups'>; name: string }) => void;
	} = $props();

	const hasChecked = $derived(checkedIds.size > 0);

	const actions = new CategoryActions();

	const movable = $derived(groups.filter((group) => group.kind === 'normal'));

	let renaming: string | null = $state(null);
	let menuOpenFor: string | null = $state(null);
	let leaving: string | null = null;

	let deletingCategory: { id: Id<'categories'>; name: string } | undefined = $state();
	let besideTheDeleted: string[] = [];
	let deleteCategoryOpen = $state(false);
	let deleteCategoryDialog: { reset: () => void } | undefined = $state();

	let funding: { review: (group: Group) => void } | undefined = $state();

	let deletingGroup: ManagedGroup | undefined = $state();
	let deleteGroupOpen = $state(false);
	let deleteGroupDialog: { reset: () => void } | undefined = $state();

	function editing(id: string) {
		return {
			get current() {
				return renaming === id;
			},
			set current(on: boolean) {
				if (on) renaming ??= id;
				else if (renaming === id) renaming = null;
			}
		};
	}

	function focusVisible(selector: string) {
		const element = firstVisible([selector]);
		element?.focus();
		return element !== undefined;
	}

	async function focusOnceItLeaves(id: string, saved: Promise<boolean>, selectors: string[]) {
		leaving = id;
		const ok = await saved;
		if (leaving === id) leaving = null;
		await tick();
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		const order = ok ? selectors : [`[data-category-id="${id}"], [data-group-id="${id}"]`];
		order.some(focusVisible);
	}

	function focusName(id: Id<'categories'>) {
		if (document.activeElement === document.body) focusVisible(`[data-category-id="${id}"]`);
	}

	async function focusAfterRename(selector: string) {
		await tick();
		focusVisible(selector);
	}

	function neighbourOf<T extends { id: string }>(list: readonly T[], id: string) {
		const at = list.findIndex((item) => item.id === id);
		return list[at + 1] ?? list[at - 1];
	}

	function categoryEntries(category: CategoryBudget, group: Group): MenuEntry[] {
		const neighbour = neighbourOf(group.categories, category.id);
		return categoryMenu(actions, category.id, {
			hidden: (saved) => {
				void focusOnceItLeaves(category.id, saved, [
					neighbour === undefined
						? `[data-group-id="${group.id}"]`
						: `[data-category-id="${neighbour.id}"]`
				]);
			},
			moved: (saved, groupId) => {
				void focusOnceItLeaves(category.id, saved, [
					`[data-category-id="${category.id}"]`,
					`[data-group-id="${groupId}"]`
				]);
			},
			rename: () => {
				renaming = category.id;
			},
			remove: () => {
				deletingCategory = { id: category.id, name: category.name };
				besideTheDeleted = [
					...(neighbour === undefined ? [] : [`[data-category-id="${neighbour.id}"]`]),
					`[data-group-id="${group.id}"]`
				];
				deleteCategoryDialog?.reset();
				deleteCategoryOpen = true;
			}
		});
	}

	function groupEntries(group: Group): MenuEntry[] {
		const at = movable.findIndex((other) => other.id === group.id);
		const above = movable[at - 1];
		const below = movable[at + 1];
		return [
			{
				kind: 'item',
				label: 'Fund targets…',
				disabled: !group.categories.some(
					(category) => category.target && category.target.needed > 0
				),
				run: () => funding?.review(group)
			},
			{
				kind: 'item',
				label: 'Add Category',
				run: () => {
					onadd({ id: group.id, name: group.name });
				}
			},
			{
				kind: 'item',
				label: 'Rename',
				run: () => {
					renaming = group.id;
				}
			},
			{
				kind: 'item',
				label: 'Move up',
				disabled: above === undefined,
				run: () => {
					if (above) actions.placeGroup(group.id, above.id);
				}
			},
			{
				kind: 'item',
				label: 'Move down',
				disabled: below === undefined,
				run: () => {
					if (below) actions.placeGroup(group.id, below.id);
				}
			},
			{
				kind: 'item',
				label: 'Hide',
				run: () => {
					const neighbour = neighbourOf(groups, group.id);
					void focusOnceItLeaves(
						group.id,
						actions.setGroupHidden(group.id, true),
						neighbour === undefined ? [] : [`[data-group-id="${neighbour.id}"]`]
					);
				}
			},
			{ kind: 'separator' },
			{
				kind: 'item',
				label: 'Delete…',
				destructive: true,
				run: () => {
					deletingGroup = actions.groups.find((managed) => managed._id === group.id);
					deleteGroupDialog?.reset();
					deleteGroupOpen = true;
				}
			}
		];
	}

	function keepFocusForRename(id: string) {
		return (event: Event) => {
			if (renaming === id || leaving === id) event.preventDefault();
		};
	}

	function returnFocusToTheRow(id: string, row: string) {
		const keep = keepFocusForRename(id);
		return (event: Event) => {
			keep(event);
			const at = document.activeElement;
			const nowhere = at === null || at === document.body || at.closest('[role="menu"]') !== null;
			if (event.defaultPrevented || !nowhere) return;
			event.preventDefault();
			[...document.querySelectorAll<HTMLElement>(row)]
				.find((element) => element.checkVisibility())
				?.focus();
		};
	}

	function tracksMenu(id: string) {
		return (open: boolean) => {
			if (open) menuOpenFor = id;
			else if (menuOpenFor === id) menuOpenFor = null;
		};
	}

	function isHandler(handler: unknown): handler is (event: Event) => void {
		return typeof handler === 'function';
	}

	function outsideFields(handler: unknown) {
		return (event: Event) => {
			if (event.target instanceof Element && event.target.closest('input, textarea')) return;
			if (isHandler(handler)) handler(event);
		};
	}

	function rowClick(id: string, open: () => void) {
		return (event: MouseEvent) => {
			if (menuOpenFor === id || renaming === id || !clickedTheRow(event)) return;
			open();
		};
	}
</script>

{#snippet name(category: CategoryBudget, group: Group)}
	{@const status = availableStatus(category)}
	{@const selected = category.id === selectedId}
	{@const checked = checkedIds.has(category.id)}
	{@const needed = neededOf(category)}
	{@const nameEditing = editing(category.id)}
	<div class="group/row flex items-center gap-1">
		<div class="min-w-0 flex-1">
			<InlineName
				name={category.name}
				label="Category name"
				bind:editing={nameEditing.current}
				onsave={(next: string) => actions.rename(category.id, next)}
				onleave={() => {
					void focusAfterRename(`[data-category-id="${category.id}"]`);
				}}
			>
				{#snippet children(shown: string)}
					<button
						type="button"
						class="block w-full rounded-sm text-left font-medium break-words whitespace-normal underline-offset-4 hover:underline active:bg-pressed xs:pl-3 pointer-coarse:min-h-11"
						aria-label={category.payment ? shown : undefined}
						aria-describedby={category.payment?.waitingOn.length
							? `waiting-${category.id}`
							: undefined}
						aria-expanded={selected}
						aria-controls={selected ? 'category-inspector' : undefined}
						data-category-id={category.id}
						onclick={() => {
							onselect(category.id);
						}}
					>
						{#if category.payment?.waitingOn.length}
							<span class="flex flex-wrap items-baseline justify-between gap-x-1">
								<span class="min-w-0 break-words">{shown}</span>
								<span
									id="waiting-{category.id}"
									class="text-xs text-warning tabular-nums sm:hidden"
								>
									Waiting {formatCents(
										category.payment.waitingOn.reduce((sum, item) => sum + item.amount, 0)
									)}
								</span>
							</span>
						{:else}
							{shown}
						{/if}
						{#if category.payment && status?.text}
							<span class="block text-xs font-normal {status.class}">{status.text}</span>
						{/if}
					</button>
				{/snippet}
			</InlineName>
		</div>
		{#if !nameEditing.current}
			<span
				class={[
					'hidden shrink-0 transition-opacity sm:inline-flex',
					hasChecked || checked
						? 'opacity-100'
						: 'opacity-0 group-hover/row:opacity-100 focus-within:opacity-100'
				]}
			>
				<Checkbox
					{checked}
					aria-label="Select {category.name}"
					onCheckedChange={() => {
						ontoggleCheck(category.id);
					}}
				/>
			</span>
		{/if}
		{#if group.kind === 'normal' && !nameEditing.current}
			<span
				class="shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100 hover:opacity-100"
			>
				<DropdownMenu.Root onOpenChange={tracksMenu(category.id)}>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Button
								variant="ghost"
								size="icon-xs"
								aria-label="Row actions for {category.name}"
								{...props}
							>
								<EllipsisIcon aria-hidden="true" />
							</Button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" onCloseAutoFocus={keepFocusForRename(category.id)}>
						<MenuEntries menu="dropdown" entries={categoryEntries(category, group)} />
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</span>
		{/if}
	</div>
	{#if category.target}
		<div class="mt-1.5 xs:pl-3">
			<TargetBar target={category.target} name={category.name} />
		</div>
	{/if}
	{#if status?.text && !category.payment}
		<span class="block text-xs whitespace-normal xs:pl-3 {status.class}">{status.text}</span>
	{/if}
	{#if needed > 0}
		<div class="mt-1.5 max-sm:mt-0 xs:pl-3 pointer-coarse:*:min-h-11">
			<AssignNeededButton
				categoryId={category.id}
				{needed}
				label="Assign {formatCents(needed)} to {category.name}"
				size="xs"
				variant="subtle"
				onassigned={() => {
					focusName(category.id);
				}}
			/>
		</div>
	{/if}
	{#if category.payment?.waitingOn.length}
		{#each category.payment.waitingOn as item (item.id)}
			<button
				type="button"
				class="hidden w-full items-center justify-between gap-x-1 rounded-sm pl-3 text-left text-xs whitespace-normal text-warning underline-offset-4 hover:underline sm:flex pointer-coarse:min-h-11"
				onclick={() => {
					onwaiting(item.id);
				}}
			>
				<span class="min-w-0 break-words">Waiting on {item.name}</span>
				<span class="tabular-nums">{formatCents(item.amount)}</span>
			</button>
		{/each}
	{/if}
	{#if actions.failure?.id === category.id}
		<p role="alert" class="text-xs text-destructive xs:pl-3" {@attach keepRefusalInView}>
			{actions.failure.message}
		</p>
	{/if}
{/snippet}

{#snippet stackedAvailable(cents: number, tone: string)}
	<span class="block text-xs font-medium tabular-nums max-sm:leading-4 @md:hidden {tone}">
		<span class="sr-only">Available </span>{formatCents(cents)}
	</span>
{/snippet}

{#snippet groupHeader(group: Group, shut: boolean)}
	{@const overspent = group.categories.filter((c) => c.status === 'overspent').length}
	{@const nameEditing = editing(group.id)}
	{@const groupCheckedCount = group.categories.filter((c) => checkedIds.has(c.id)).length}
	{@const allChecked = group.categories.length > 0 && groupCheckedCount === group.categories.length}
	{@const someChecked = groupCheckedCount > 0 && !allChecked}
	<div class="group/row flex items-center gap-1">
		<InlineName
			name={group.name}
			label="Category Group name"
			bind:editing={nameEditing.current}
			onsave={(next: string) => actions.renameGroup(group.id, next)}
			onleave={() => {
				void focusAfterRename(`[data-group-id="${group.id}"]`);
			}}
		>
			{#snippet children(shown: string)}
				<button
					type="button"
					class="flex min-w-0 flex-1 items-center gap-1 rounded-sm text-left text-foreground active:bg-pressed pointer-coarse:min-h-11"
					aria-expanded={!shut}
					data-group-id={group.id}
					onclick={() => {
						ontoggle(group.id);
					}}
				>
					<ChevronRightIcon
						aria-hidden="true"
						class={[
							'mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
							!shut && 'rotate-90'
						]}
					/>
					<span class="min-w-0">
						<span class="block text-sm font-medium break-words whitespace-normal max-sm:leading-5">
							{shown}
						</span>
						{#if shut && overspent > 0}
							<span class="block text-xs font-medium whitespace-normal text-destructive">
								{overspent} overspent
							</span>
						{/if}
					</span>
				</button>
			{/snippet}
		</InlineName>
		{#if group.categories.length > 0 && !nameEditing.current}
			<span
				class={[
					'hidden shrink-0 transition-opacity sm:inline-flex',
					hasChecked || allChecked || someChecked
						? 'opacity-100'
						: 'opacity-0 group-hover/row:opacity-100 focus-within:opacity-100'
				]}
			>
				<Checkbox
					checked={allChecked}
					indeterminate={someChecked}
					aria-label="Select {group.name}"
					onCheckedChange={() => {
						ontoggleGroupCheck(group);
					}}
				/>
			</span>
		{/if}
		{#if group.kind === 'normal'}
			<span
				class="shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100 hover:opacity-100"
			>
				<DropdownMenu.Root onOpenChange={tracksMenu(group.id)}>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Button variant="ghost" size="icon-xs" aria-label="{group.name} actions" {...props}>
								<EllipsisIcon aria-hidden="true" />
							</Button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end" onCloseAutoFocus={keepFocusForRename(group.id)}>
						<MenuEntries menu="dropdown" entries={groupEntries(group)} />
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</span>
		{/if}
	</div>
	{#if actions.failure?.id === group.id}
		<p role="alert" class="mt-1 text-xs font-normal text-destructive" {@attach keepRefusalInView}>
			{actions.failure.message}
		</p>
	{/if}
{/snippet}

{#snippet groupCells(group: Group)}
	<Table.Cell align="end" numeric>
		<span class="font-medium">{formatCents(group.assigned)}</span>
		{@render stackedAvailable(group.available, group.available < 0 ? 'text-destructive' : '')}
	</Table.Cell>
	<Table.Cell align="end" numeric showFrom="xl">
		<span class="font-medium">{formatCents(group.activity)}</span>
	</Table.Cell>
	<Table.Cell align="end" numeric showFrom="md">
		<span class={['font-medium', group.available < 0 && 'text-destructive']}>
			{formatCents(group.available)}
		</span>
	</Table.Cell>
{/snippet}

<div
	class="@container max-sm:-mx-2 max-sm:[&_tbody_td]:py-0 max-sm:[&_tbody_th]:py-0 max-sm:[&_thead_th]:h-9 max-sm:[&_thead_th]:pb-1 max-sm:[&_thead_th]:leading-4"
>
	<Table.Root layout="fixed">
		<Table.Header>
			<Table.Row>
				<Table.Head>Category</Table.Head>
				<Table.Head width="assigned" align="end">
					Assigned
					<span class="block @md:hidden">Available</span>
				</Table.Head>
				<Table.Head width="amount" align="end" showFrom="xl">Activity</Table.Head>
				<Table.Head width="amount" align="end" showFrom="md">Available</Table.Head>
			</Table.Row>
		</Table.Header>
		{#each groups as group (group.id)}
			{@const shut = collapsed.has(group.id)}
			<Table.Body>
				<ContextMenu.Root onOpenChange={tracksMenu(group.id)}>
					<ContextMenu.Trigger disabled={group.kind !== 'normal'}>
						{#snippet child({ props })}
							<Table.Row
								{...props}
								tabindex={undefined}
								data-state={undefined}
								weight="group"
								opens
								holds={group.kind === 'normal'}
								onclick={rowClick(group.id, () => {
									ontoggle(group.id);
								})}
							>
								<Table.Head scope="rowgroup" variant="group">
									{@render groupHeader(group, shut)}
								</Table.Head>
								{@render groupCells(group)}
							</Table.Row>
						{/snippet}
					</ContextMenu.Trigger>
					<ContextMenu.Content
						onCloseAutoFocus={returnFocusToTheRow(group.id, `[data-group-id="${group.id}"]`)}
					>
						<MenuEntries menu="context" entries={groupEntries(group)} />
					</ContextMenu.Content>
				</ContextMenu.Root>
				{#if !shut}
					{#each group.categories as category (category.id)}
						{@const status = availableStatus(category)}
						{@const selected = category.id === selectedId}
						{@const checked = checkedIds.has(category.id)}
						<ContextMenu.Root onOpenChange={tracksMenu(category.id)}>
							<ContextMenu.Trigger disabled={group.kind !== 'normal'}>
								{#snippet child({ props }: { props: Record<string, unknown> })}
									<Table.Row
										{...props}
										oncontextmenu={outsideFields(props.oncontextmenu)}
										onpointerdown={outsideFields(props.onpointerdown)}
										tabindex={undefined}
										data-state={selected ? 'selected' : undefined}
										data-checked={checked ? '' : undefined}
										opens
										holds={group.kind === 'normal'}
										onclick={rowClick(category.id, () => {
											onselect(category.id);
										})}
									>
										<Table.Cell>{@render name(category, group)}</Table.Cell>
										<Table.Cell align="end">
											<div class="relative -mr-2 sm:-mr-3">
												{#key month}
													<AssignedInput
														quiet
														{month}
														categoryId={category.id}
														amount={category.assigned}
														label="Assigned for {category.name}"
													/>
												{/key}
											</div>
											{@render stackedAvailable(category.available, status?.class ?? '')}
										</Table.Cell>
										<Table.Cell align="end" numeric showFrom="xl">
											<ActivityLink {category} {month} />
										</Table.Cell>
										<Table.Cell align="end" numeric showFrom="md">
											<AvailablePopover {category} {view} {onselect} />
										</Table.Cell>
									</Table.Row>
								{/snippet}
							</ContextMenu.Trigger>
							<ContextMenu.Content
								onCloseAutoFocus={returnFocusToTheRow(
									category.id,
									`[data-category-id="${category.id}"]`
								)}
							>
								<MenuEntries menu="context" entries={categoryEntries(category, group)} />
							</ContextMenu.Content>
						</ContextMenu.Root>
					{/each}
				{/if}
			</Table.Body>
		{/each}
	</Table.Root>
</div>

<FundTargetsDialog bind:this={funding} />
<DeleteCategoryDialog
	bind:this={deleteCategoryDialog}
	bind:open={deleteCategoryOpen}
	category={deletingCategory}
	groups={actions.groups}
	focusAfterDelete={() => firstVisible(besideTheDeleted) ?? mainRegion()}
/>
<DeleteGroupDialog
	bind:this={deleteGroupDialog}
	bind:open={deleteGroupOpen}
	group={deletingGroup}
	groups={actions.groups}
/>
