<script lang="ts">
	import CalendarCheckIcon from '@lucide/svelte/icons/calendar-check';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import Redo2Icon from '@lucide/svelte/icons/redo-2';
	import Undo2Icon from '@lucide/svelte/icons/undo-2';
	import XIcon from '@lucide/svelte/icons/x';
	import { Result } from 'effect';
	import { tick, untrack } from 'svelte';
	import { on } from 'svelte/events';
	import { MediaQuery, SvelteSet } from 'svelte/reactivity';

	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { getShellQueries } from '$lib/shellQueries.svelte';
	import type { Id } from '$convex/_generated/dataModel';
	import { getAccounts } from '$lib/accounts.svelte';
	import { getBankConnections } from '$lib/bankConnections.svelte';
	import { getBudgetMonth, type BudgetView } from '$lib/budget.svelte';
	import AccountDialog from '$lib/components/accounts/account-dialog.svelte';
	import AddCategoryDialog from '$lib/components/budget/add-category-dialog.svelte';
	import AutoAssignMenu from '$lib/components/budget/auto-assign-menu.svelte';
	import BudgetTable from '$lib/components/budget/budget-table.svelte';
	import CategoryInspector from '$lib/components/budget/category-inspector.svelte';
	import FixRtaPopover from '$lib/components/budget/fix-rta-popover.svelte';
	import HiddenCategories from '$lib/components/budget/hidden-categories.svelte';
	import MonthPicker from '$lib/components/budget/month-picker.svelte';
	import RtaPopover from '$lib/components/budget/rta-popover.svelte';
	import UpcomingList from '$lib/components/budget/upcoming-list.svelte';
	import CutoverDate from '$lib/components/settings/cutover-date.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { isIsoMonth, monthOf } from '$lib/domain/dates';
	import { formatUnapprovedCount } from '$lib/domain/unapproved';
	import { formatBankChangeCount } from '$lib/domain/bankChanges';
	import { firstVisible, mainRegion, type FocusDestination } from '$lib/focusReturn';
	import { keepInUrl } from '$lib/keepInUrl';
	import { ScrollArea } from '$lib/components/ui/scroll-area';

	const accounts = getAccounts();
	const bank = getBankConnections();
	const budget = getBudgetMonth();

	const monthAt = (url: URL, returnedToAnEntry: boolean) => {
		const linked = url.searchParams.get('month');
		if (linked !== null && isIsoMonth(linked)) return linked;
		return returnedToAnEntry ? monthOf(budget.today) : budget.month;
	};
	budget.month = monthAt(page.url, navigating.type === 'popstate');
	let arrivedAt = page.url;
	$effect(() => {
		const url = page.url;
		if (url === arrivedAt) return;
		arrivedAt = url;
		budget.month = untrack(() => monthAt(url, navigating.type === 'popstate'));
	});
	$effect(() =>
		on(window, 'popstate', () => {
			const shownWithoutNavigating = page.url.href === location.href;
			if (shownWithoutNavigating) budget.month = monthAt(page.url, true);
		})
	);
	$effect(() => {
		const kept = new URL(location.href);
		if (budget.month === monthOf(budget.today)) kept.searchParams.delete('month');
		else kept.searchParams.set('month', budget.month);
		keepInUrl(kept);
	});
	const { settings, unapprovedCount: unapproved, bankChangeCount: bankChanges } = getShellQueries();
	const unapprovedCount = $derived(unapproved.data ?? 0);
	const bankChangeCount = $derived(bankChanges.data ?? { count: 0, complete: true });
	let addAccountOpen = $state(false);
	let cutoverUnsetOnArrival = $state(false);

	$effect(() => {
		if (settings.data?.cutoverDate === null) cutoverUnsetOnArrival = true;
	});
	let adding: 'group' | 'category' = $state('group');
	let addingOpen = $state(false);

	let addDialog:
		| { reset: (inGroup?: Id<'categoryGroups'>) => void; saving: () => boolean }
		| undefined = $state();

	const COLLAPSED_KEY = 'budge.collapsedGroups';
	const collapsed = new SvelteSet<Id<'categoryGroups'>>(rememberedCollapsed());

	function rememberedCollapsed(): Id<'categoryGroups'>[] {
		const stored = Result.try(() => {
			const parsed: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
			return Array.isArray(parsed)
				? parsed.filter((id): id is Id<'categoryGroups'> => typeof id === 'string')
				: [];
		});
		return Result.isSuccess(stored) ? stored.success : [];
	}

	function rememberCollapsed() {
		Result.try(() => {
			localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
		});
	}

	function toggleGroup(id: Id<'categoryGroups'>) {
		if (collapsed.has(id)) collapsed.delete(id);
		else collapsed.add(id);
		rememberCollapsed();
	}

	function expandGroupOf(id: Id<'categories'>) {
		const group = view?.groups.find((g) => g.categories.some((c) => c.id === id));
		if (group === undefined || !collapsed.has(group.id)) return;
		collapsed.delete(group.id);
		rememberCollapsed();
	}

	const view = $derived(budget.shown);
	const readyToAssign = $derived(budget.readyToAssign);
	const ready = $derived(view !== undefined && (bank.loaded || bank.failed));
	const groupsACategoryCanJoin = $derived(
		view?.groups
			.filter((group) => group.kind === 'normal')
			.map((group) => ({ id: group.id, name: group.name })) ?? []
	);

	const wide = new MediaQuery('(min-width: 1280px)');
	const compactToolbar = new MediaQuery('(max-width: 639px)', false);
	const navigatingMonth = $derived(
		budget.stale || view === undefined || view.month !== budget.month
	);
	type SelectionSource = 'category' | 'overspent' | 'upcoming' | 'hidden' | 'waiting';
	let selection = $state<{
		id: Id<'categories'>;
		source: SelectionSource;
		hidden: boolean;
	} | null>(null);
	const selectedId = $derived(selection?.id ?? null);

	const checkedIds = new SvelteSet<Id<'categories'>>();
	let selectionMode = $state(false);
	let fixRtaOpen = $state(false);

	const checkedList = $derived([...checkedIds]);

	function toggleSelectionMode() {
		if (selectionMode) {
			checkedIds.clear();
			selectionMode = false;
		} else {
			selectionMode = true;
		}
	}

	function toggleCategoryCheck(id: Id<'categories'>) {
		if (checkedIds.has(id)) checkedIds.delete(id);
		else checkedIds.add(id);
	}

	function toggleGroupCheck(group: BudgetView['groups'][number]) {
		const ids = group.categories.map((category) => category.id);
		const allSelected = ids.length > 0 && ids.every((id) => checkedIds.has(id));
		for (const id of ids) {
			if (allSelected) checkedIds.delete(id);
			else checkedIds.add(id);
		}
	}

	function clearChecked() {
		checkedIds.clear();
	}

	const shownCategories = $derived(view?.groups.flatMap((group) => group.categories) ?? []);
	$effect(() => {
		if (budget.stale || view === undefined || checkedIds.size === 0) return;
		const shown = new Set(shownCategories.map((category) => category.id));
		untrack(() => {
			for (const id of [...checkedIds]) {
				if (!shown.has(id)) checkedIds.delete(id);
			}
		});
	});
	$effect.pre(() => {
		if (selection?.hidden && !budget.stale && shownCategories.some((c) => c.id === selection?.id)) {
			selection.hidden = false;
		}
	});
	const selected = $derived(
		shownCategories.find((c) => c.id === selectedId) ??
			(selection?.hidden ? view?.hidden.find((c) => c.id === selectedId) : undefined)
	);
	const selectedHidden = $derived(view?.hidden.some((c) => c.id === selectedId) ?? false);
	let inspection = $state<{
		opening: NonNullable<typeof selection>;
		category: NonNullable<typeof selected>;
	}>();
	$effect.pre(() => {
		if (selection && selected) inspection = { opening: selection, category: selected };
	});
	const selectedGroupId = $derived(
		selectedId === null
			? undefined
			: view?.groups.find((group) => group.categories.some((c) => c.id === selectedId))?.id
	);
	let besideSelected: string[] = [];
	$effect.pre(() => {
		if (selected === undefined || view === undefined) return;
		const group = view.groups.find((g) => g.categories.some((c) => c.id === selected.id));
		if (group === undefined) return;
		const at = group.categories.findIndex((c) => c.id === selected.id);
		const neighbour = group.categories[at + 1] ?? group.categories[at - 1];
		besideSelected = [
			...(neighbour === undefined ? [] : [`[data-category-id="${neighbour.id}"]`]),
			`[data-group-id="${group.id}"]`
		];
	});

	const besideTheLastSelected: FocusDestination = () =>
		firstVisible(besideSelected) ?? mainRegion();

	let selectedPlacement: { id: Id<'categories'>; group: Id<'categoryGroups'> } | null = null;
	$effect.pre(() => {
		const id = selectedId;
		const group = selectedGroupId;
		if (id === null || group === undefined) return;
		const movedGroups = selectedPlacement?.id === id && selectedPlacement.group !== group;
		selectedPlacement = { id, group };
		if (movedGroups)
			untrack(() => {
				expandGroupOf(id);
			});
	});

	interface Need {
		text: string;
		short?: string;
		link?: { path: '/transactions' | '/bank'; query: string };
		action?: () => void;
		fixRta?: true;
		tone: 'bad' | 'warn';
	}

	const needs = $derived.by((): Need[] => {
		if (view === undefined) return [];
		const list: Need[] = [];
		if (readyToAssign && readyToAssign.amount < 0) {
			list.push({
				text: 'fix-rta',
				fixRta: true,
				tone: 'bad'
			});
		}
		if (view.overspent.length > 0) {
			const count = view.overspent.length;
			list.push({
				text: `${String(count)} ${count === 1 ? 'Category' : 'Categories'} overspent`,
				short: `${String(count)} overspent`,
				action: () => void stepOverspent(view.overspent.map((over) => over.id)),
				tone: 'bad'
			});
		}
		if (bank.needingYou > 0) {
			list.push({
				text: `Bank: ${String(bank.needingYou)} ${bank.needingYou === 1 ? 'thing needs' : 'things need'} you`,
				short: `Bank: ${String(bank.needingYou)} to do`,
				link: { path: '/bank', query: '' },
				tone: bank.broken ? 'bad' : 'warn'
			});
		}
		if (view.uncategorizedCount > 0) {
			const count = view.uncategorizedCount;
			list.push({
				text: `${String(count)} Uncategorized`,
				link: { path: '/transactions', query: '?category=uncategorized' },
				tone: 'warn'
			});
		}
		if (unapprovedCount > 0) {
			list.push({
				text: `${formatUnapprovedCount(unapprovedCount)} Unapproved`,
				link: { path: '/transactions', query: '?status=unapproved' },
				tone: 'warn'
			});
		}
		if (bankChangeCount.count > 0 || !bankChangeCount.complete) {
			list.push({
				text: formatBankChangeCount(bankChangeCount),
				link: { path: '/transactions', query: '?status=bank-changes' },
				tone: 'warn'
			});
		}
		return list;
	});

	let upcomingSelection = $state<{ month: string; id: Id<'categories'> } | null>(null);

	async function select(id: Id<'categories'>, source: SelectionSource = 'category') {
		upcomingSelection = null;
		selection =
			selectedId === id && source === 'category'
				? null
				: {
						id,
						source,
						hidden: view?.hidden.some((c) => c.id === id) ?? false
					};
		if (selectedId !== null) expandGroupOf(selectedId);
		if (selectedId !== null && (wide.current || source === 'waiting')) await focusInspector(id);
	}

	async function focusInspector(id: Id<'categories'>, edit = false) {
		await tick();
		if (selectedId !== id) return;
		const inspector = document.getElementById('category-inspector');
		if (!inspector) return;
		inspector
			.closest('[data-slot="dialog-body"], [data-slot="scroll-area-viewport"]')
			?.scrollTo({ top: 0 });
		const input = edit ? inspector.querySelector<HTMLInputElement>('input[data-assigned]') : null;
		(input ?? inspector).focus({ preventScroll: true });
		if (wide.current) inspector.firstElementChild?.scrollIntoView({ block: 'nearest' });
	}

	function openUpcoming(row: BudgetView['upcoming'][number]) {
		budget.goTo(monthOf(row.overdue ? budget.today : row.dueDate));
		upcomingSelection = { month: budget.month, id: row.id };
	}

	$effect(() => {
		const request = upcomingSelection;
		if (!request) return;
		if (budget.month !== request.month) upcomingSelection = null;
		else if (budget.view?.month === request.month) {
			upcomingSelection = null;
			untrack(() => void select(request.id, 'upcoming'));
		}
	});

	async function stepOverspent(ids: Id<'categories'>[]) {
		const at = selectedId === null ? -1 : ids.indexOf(selectedId);
		const target = ids[(at + 1) % ids.length];
		if (target === undefined) return;
		await select(target, 'overspent');
		[...document.querySelectorAll<HTMLElement>(`[data-category-id="${target}"]`)]
			.find((button) => button.checkVisibility())
			?.scrollIntoView({ block: 'center' });
	}

	function stepsAround(id: Id<'categories'>) {
		const at = shownCategories.findIndex((c) => c.id === id);
		const near = (offset: number) => {
			const category = at === -1 ? undefined : shownCategories[at + offset];
			return category === undefined ? undefined : { id: category.id, name: category.name };
		};
		return { previous: near(-1), next: near(1) };
	}

	async function stepTo(id: Id<'categories'>) {
		selection = { id, source: 'category', hidden: false };
		expandGroupOf(id);
		await focusInspector(id, !wide.current);
	}

	function leaveEscapeInsideTheInspectorToIt(event: KeyboardEvent) {
		if (document.getElementById('category-inspector')?.contains(document.activeElement))
			event.preventDefault();
	}

	let focusAfterClose = $state<{ month: string; opening: NonNullable<typeof selection> }>();

	async function closeInspector() {
		if (!selection) return;
		const request = { month: budget.month, opening: selection };
		selection = null;
		await tick();
		focusAfterClose = request;
	}

	$effect(() => {
		const request = focusAfterClose;
		if (!request) return;
		function cancel() {
			focusAfterClose = undefined;
		}
		if (selection || budget.month !== request.month || budget.error) {
			cancel();
			return;
		}
		if (budget.stale) {
			const listeners = new AbortController();
			for (const type of ['pointerdown', 'keydown', 'focusin'] as const) {
				on(window, type, cancel, { capture: true, signal: listeners.signal });
			}
			return () => {
				listeners.abort();
			};
		}
		cancel();
		const { id, source } = request.opening;
		const origin = firstVisible([
			...(source === 'upcoming' ? [`[data-upcoming-category-id="${id}"]`] : []),
			...(source === 'overspent' ? ['[data-overspent-action]'] : []),
			`[data-hidden-category-id="${id}"]`,
			`[data-category-id="${id}"]`
		]);
		(origin ?? mainRegion())?.focus();
	});

	$effect(() => {
		if (selectedId === null || view === undefined || budget.stale || selected !== undefined) return;
		void (async () => {
			selection = null;
			await tick();
			if (document.activeElement === null || document.activeElement === document.body) {
				besideTheLastSelected()?.focus();
			}
		})();
	});

	function add(kind: 'group' | 'category', inGroup?: Id<'categoryGroups'>) {
		adding = kind;
		addDialog?.reset(inGroup);
		addingOpen = true;
	}

	function isEditableTarget(target: EventTarget | null) {
		return (
			target instanceof Element &&
			target.closest('input, textarea, select, [contenteditable], [role="textbox"]') !== null
		);
	}

	function budgetShortcut(event: KeyboardEvent): 'undo' | 'redo' | null {
		if (event.defaultPrevented || event.altKey || event.isComposing) return null;
		if (!event.metaKey && !event.ctrlKey) return null;
		const key = event.key.toLowerCase();
		if (key === 'z' && !event.shiftKey) return 'undo';
		if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)) return 'redo';
		return null;
	}

	function handleBudgetKeydown(event: KeyboardEvent) {
		if (event.repeat || navigatingMonth) return;
		const action = budgetShortcut(event);
		if (action === null || isEditableTarget(event.target)) return;
		if (
			document.querySelector(
				'[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])'
			)
		)
			return;
		if (action === 'undo' && budget.canUndo) {
			event.preventDefault();
			void budget.undo();
		} else if (action === 'redo' && budget.canRedo) {
			event.preventDefault();
			void budget.redo();
		}
	}
</script>

<svelte:window onkeydown={handleBudgetKeydown} />

<svelte:head>
	<title>Budget · Budge</title>
</svelte:head>

{#if budget.error}
	<p role="alert" class="text-destructive">
		Budge couldn't load the budget. Try reloading the page.
	</p>
{:else if !ready || view === undefined}
	<p role="status" class="text-muted-foreground">Loading…</p>
{:else}
	<div class="flex flex-col gap-0 max-sm:-mt-5 sm:gap-7">
		<header
			class={[
				'flex flex-wrap items-end justify-between gap-x-8 gap-y-1 sm:gap-y-4',
				!selected && 'max-w-5xl'
			]}
		>
			<div class="flex w-full flex-col gap-1 sm:w-auto sm:gap-1.5">
				<h1 class="text-2xl font-bold tracking-tight max-sm:sr-only">Budget</h1>
				<div class="-mx-2 flex items-center justify-between sm:mr-0 sm:gap-1">
					<Button
						variant="ghost"
						size="icon"
						aria-label="Previous month"
						disabled={!budget.canGoBack}
						onclick={() => {
							budget.previous();
						}}
					>
						<ChevronLeftIcon />
					</Button>
					<h2
						aria-live="polite"
						class="min-w-0 text-center text-base font-semibold whitespace-nowrap sm:min-w-40 sm:text-lg"
					>
						<MonthPicker />
					</h2>
					<Button
						variant="ghost"
						size="icon"
						aria-label="Next month"
						onclick={() => {
							budget.next();
						}}
					>
						<ChevronRightIcon />
					</Button>
					<div class={['max-sm:hidden', budget.onThisMonth && 'invisible']}>
						<Button
							variant="ghost"
							size="sm"
							onclick={() => {
								budget.thisMonth();
							}}
						>
							<CalendarCheckIcon aria-hidden="true" />
							<span class="max-sm:sr-only">This month</span>
						</Button>
					</div>
					<div class="sm:hidden">{@render editCategoriesMenu()}</div>
				</div>
			</div>
			{#if readyToAssign}
				<div class="flex w-full flex-col sm:w-auto sm:items-end">
					<div
						class="flex w-full items-baseline justify-between gap-2 sm:w-auto sm:flex-col sm:items-end sm:gap-0"
					>
						<div class="text-xs font-medium text-muted-foreground sm:text-sm">
							<p>Ready to Assign</p>
							{#if budget.hasRefusedAssignmentEdits}<p class="text-xs">Last saved totals</p>{/if}
						</div>
						<RtaPopover
							{view}
							disabled={navigatingMonth}
							onfix={() => {
								fixRtaOpen = true;
							}}
						/>
					</div>
					{#if compactToolbar.current && view.groups.length > 0}
						<div class="flex flex-wrap items-center gap-1 pointer-coarse:pb-2.5">
							<AutoAssignMenu
								{view}
								selectedIds={checkedList}
								disabled={navigatingMonth}
								size="xs"
							/>
							<Button
								variant={selectionMode ? 'secondary' : 'ghost'}
								size="xs"
								aria-pressed={selectionMode}
								disabled={navigatingMonth}
								onclick={toggleSelectionMode}
							>
								{selectionMode ? 'Done' : 'Select'}
							</Button>
							{#if checkedList.length > 0}
								<Button variant="ghost" size="xs" onclick={clearChecked}>
									<XIcon aria-hidden="true" />
									Clear selection
								</Button>
							{/if}
							{#if budget.canUndo}
								<Button
									variant="ghost"
									size="xs"
									disabled={navigatingMonth}
									aria-label={budget.undoLabel ? `Undo ${budget.undoLabel}` : 'Undo'}
									aria-keyshortcuts="Control+Z Meta+Z"
									onclick={() => {
										void budget.undo();
									}}
								>
									<Undo2Icon aria-hidden="true" />
									Undo
								</Button>
							{/if}
							{#if budget.canRedo}
								<Button
									variant="ghost"
									size="xs"
									disabled={navigatingMonth}
									aria-label={budget.redoLabel ? `Redo ${budget.redoLabel}` : 'Redo'}
									aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
									onclick={() => {
										void budget.redo();
									}}
								>
									<Redo2Icon aria-hidden="true" />
									Redo
								</Button>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
		</header>

		{#if cutoverUnsetOnArrival}
			<div class="max-w-2xl rounded-lg border bg-card p-5 sm:p-6">
				<CutoverDate />
			</div>
		{/if}

		{#snippet needText(need: Need)}
			{#if need.short === undefined}
				{need.text}
			{:else}
				<span class="sm:hidden">{need.short}</span><span class="hidden sm:inline">{need.text}</span>
			{/if}
		{/snippet}
		{#if needs.length > 0}
			<section
				aria-label="Needs you"
				class={!selected ? 'max-w-5xl' : undefined}
				inert={budget.stale}
			>
				<ul
					class="flex flex-wrap items-baseline gap-x-2 text-xs font-medium sm:gap-x-4 sm:gap-y-1 sm:text-sm"
				>
					{#each needs as need (need.text)}
						{@const tone = need.tone === 'bad' ? 'text-destructive' : 'text-warning'}
						<li class={tone}>
							{#if need.fixRta}
								<FixRtaPopover
									{view}
									bind:open={fixRtaOpen}
									disabled={navigatingMonth}
									onCheckOtherMonth={() => {
										if (budget.canGoBack) budget.previous();
										else budget.next();
									}}
								/>
							{:else if need.link}
								<a
									href="{resolve(need.link.path)}{need.link.query}"
									class="flex min-h-8 items-center rounded-sm underline underline-offset-4 pointer-coarse:min-h-11"
								>
									{@render needText(need)}
								</a>
							{:else if need.action}
								<button
									type="button"
									data-overspent-action
									class="min-h-8 rounded-sm text-left underline underline-offset-4 pointer-coarse:min-h-11"
									onclick={need.action}
								>
									{@render needText(need)}
								</button>
							{:else}
								<span>{@render needText(need)}</span>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if accounts.all.length === 0 && settings.data?.cutoverDate !== null}
			<section
				class="flex max-w-2xl flex-col items-start gap-3 rounded-lg border border-dashed border-input p-6"
			>
				<div class="flex flex-wrap gap-2">
					<Button onclick={() => (addAccountOpen = true)}>
						<PlusIcon aria-hidden="true" />
						Add Account
					</Button>
					<Button variant="outline" href={resolve('/bank')}>Connect a bank</Button>
				</div>
			</section>
		{/if}

		{#if !wide.current && view.upcoming.length > 0}
			<div inert={budget.stale}>
				<UpcomingList
					upcoming={view.upcoming}
					today={budget.today}
					hidden={view.hidden}
					compact
					onselect={openUpcoming}
				/>
			</div>
		{/if}

		<section aria-label="Categories" class="flex flex-col gap-0 sm:gap-4">
			{#if !compactToolbar.current}
				<div class={['flex flex-wrap items-center gap-2', !selected && 'max-w-5xl']}>
					<Button
						variant="outline"
						size="sm"
						disabled={addDialog?.saving() === true && adding !== 'group'}
						onclick={() => {
							add('group');
						}}
					>
						<PlusIcon aria-hidden="true" />
						Add Category Group
					</Button>
					<Button
						variant="outline"
						size="sm"
						disabled={addDialog?.saving() === true && adding !== 'category'}
						onclick={() => {
							add('category');
						}}
					>
						<PlusIcon aria-hidden="true" />
						Add Category
					</Button>
					{#if view.groups.length > 0}
						<AutoAssignMenu {view} selectedIds={checkedList} disabled={navigatingMonth} size="sm" />
						<Button
							variant={selectionMode ? 'secondary' : 'ghost'}
							size="sm"
							aria-pressed={selectionMode}
							disabled={navigatingMonth}
							onclick={toggleSelectionMode}
						>
							{selectionMode ? 'Done' : 'Select'}
						</Button>
					{/if}
					{#if checkedList.length > 0}
						<Button variant="ghost" size="sm" onclick={clearChecked}>
							<XIcon aria-hidden="true" />
							Clear selection
						</Button>
					{/if}
					{#if budget.canUndo}
						<Button
							variant="ghost"
							size="sm"
							disabled={navigatingMonth}
							aria-label={budget.undoLabel ? `Undo ${budget.undoLabel}` : 'Undo'}
							aria-keyshortcuts="Control+Z Meta+Z"
							onclick={() => {
								void budget.undo();
							}}
						>
							<Undo2Icon aria-hidden="true" />
							Undo
						</Button>
					{/if}
					{#if budget.canRedo}
						<Button
							variant="ghost"
							size="sm"
							disabled={navigatingMonth}
							aria-label={budget.redoLabel ? `Redo ${budget.redoLabel}` : 'Redo'}
							aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
							onclick={() => {
								void budget.redo();
							}}
						>
							<Redo2Icon aria-hidden="true" />
							Redo
						</Button>
					{/if}
					{#if wide.current && !selected && view.upcoming.length > 0}
						<Button
							variant="ghost"
							size="sm"
							disabled={navigatingMonth}
							onclick={() => {
								document
									.getElementById('upcoming-targets')
									?.scrollIntoView({ behavior: 'smooth', block: 'start' });
							}}
						>
							Upcoming ({view.upcoming.length})
						</Button>
					{/if}
				</div>
			{/if}
			{#if budget.undoNotice}
				<div
					role="status"
					class="flex max-w-5xl flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-sm"
				>
					<span>{budget.undoNotice.label} ({budget.undoNotice.count})</span>
					<div class="flex items-center gap-1.5">
						<Button
							variant="outline"
							size="xs"
							disabled={!budget.canUndo}
							onclick={() => {
								void budget.undo();
							}}
						>
							Undo
						</Button>
						<Button
							variant="ghost"
							size="xs"
							onclick={() => {
								budget.dismissUndoNotice();
							}}
						>
							Dismiss
						</Button>
					</div>
				</div>
			{/if}
			{#if budget.actionError}
				<div
					role="alert"
					class="flex max-w-5xl flex-wrap items-center justify-between gap-2 rounded-md border border-destructive bg-destructive-tint px-3 py-2 text-sm text-destructive"
				>
					<span>{budget.actionError}</span>
					<Button
						variant="ghost"
						size="xs"
						onclick={() => {
							budget.dismissActionError();
						}}
					>
						Dismiss
					</Button>
				</div>
			{/if}
			{#if view.groups.length > 0 || (wide.current && selected)}
				<div
					class={['xl:flex xl:items-start xl:gap-8', !selected && 'max-w-5xl']}
					aria-busy={budget.stale}
				>
					<div class={['min-w-0 flex-1', budget.stale && 'opacity-60']} inert={budget.stale}>
						{#if view.groups.length > 0}
							<BudgetTable
								{view}
								groups={view.groups}
								month={view.month}
								selectedId={selected?.id ?? null}
								{checkedIds}
								selecting={selectionMode}
								disabled={navigatingMonth}
								{collapsed}
								onselect={(id) => void select(id)}
								onwaiting={(id) => void select(id, 'waiting')}
								ontoggle={toggleGroup}
								ontoggleCheck={toggleCategoryCheck}
								ontoggleGroupCheck={toggleGroupCheck}
								onadd={(group: { id: Id<'categoryGroups'>; name: string }) => {
									add('category', group.id);
								}}
							/>
						{/if}
					</div>
					{#if wide.current && selected}
						<div
							class={[
								'sticky top-8 -m-1 flex max-h-side-panel-height w-82 shrink-0 flex-col',
								budget.stale && 'opacity-60'
							]}
							inert={budget.stale}
						>
							<ScrollArea>
								<div class="flex flex-col gap-6 p-1">
									<div class="rounded-lg border bg-card p-5">{@render inspector()}</div>
								</div>
							</ScrollArea>
						</div>
					{/if}
				</div>
			{/if}
			{#if wide.current && !selected && view.upcoming.length > 0}
				<div id="upcoming-targets" class="max-w-5xl border-t pt-6" inert={budget.stale}>
					<UpcomingList
						upcoming={view.upcoming}
						today={budget.today}
						hidden={view.hidden}
						onselect={openUpcoming}
					/>
				</div>
			{/if}
		</section>

		<div inert={budget.stale}>
			<HiddenCategories
				hidden={view.hidden}
				{selectedId}
				inspect={(id) => void select(id, 'hidden')}
				reveal={expandGroupOf}
			/>
		</div>
	</div>
{/if}

{#snippet editCategoriesMenu()}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button variant="ghost" size="icon" aria-label="Add Category or Group" {...props}>
					<PlusIcon aria-hidden="true" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end">
			<DropdownMenu.Item
				disabled={addDialog?.saving() === true && adding !== 'group'}
				onSelect={() => {
					add('group');
				}}
			>
				Add Category Group
			</DropdownMenu.Item>
			<DropdownMenu.Item
				disabled={addDialog?.saving() === true && adding !== 'category'}
				onSelect={() => {
					add('category');
				}}
			>
				Add Category
			</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/snippet}

{#snippet inspector()}
	{#if view && inspection}
		{@const inspected = inspection.category}
		{#key inspection.opening}
			<CategoryInspector
				category={inspected}
				hidden={view.hidden.some((c) => c.id === inspected.id)}
				{view}
				editAssigned={!wide.current}
				readyToAssign={wide.current ? undefined : readyToAssign?.amount}
				onwaiting={(id) => void select(id, 'waiting')}
				steps={selectedHidden ? undefined : stepsAround(inspected.id)}
				onstep={(id) => void stepTo(id)}
				onclose={() => void closeInspector()}
				focusAfterRemoval={besideTheLastSelected}
			/>
		{/key}
	{/if}
{/snippet}

{#if !wide.current}
	<Dialog.Root
		open={selected !== undefined}
		onOpenChange={(open) => {
			if (!open) void closeInspector();
		}}
	>
		<Dialog.Content
			showCloseButton={false}
			aria-label={selected?.name}
			onOpenAutoFocus={(event: Event) => {
				event.preventDefault();
				if (selectedId !== null) void focusInspector(selectedId);
			}}
			onEscapeKeydown={leaveEscapeInsideTheInspectorToIt}
			returnFocus={{ fallback: besideTheLastSelected }}
		>
			{@render inspector()}
		</Dialog.Content>
	</Dialog.Root>
{/if}

<AccountDialog bind:open={addAccountOpen} />
<AddCategoryDialog
	bind:this={addDialog}
	bind:open={addingOpen}
	kind={adding}
	groups={groupsACategoryCanJoin}
/>
