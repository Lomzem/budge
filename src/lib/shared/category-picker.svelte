<script lang="ts" module>
	import { MediaQuery } from 'svelte/reactivity';

	const phone = new MediaQuery('(max-width: 639px)', false);

	function toneOf(cents: number) {
		if (cents < 0) return 'text-destructive';
		return cents > 0 ? 'text-funded' : 'text-muted-foreground';
	}
</script>

<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import * as Command from '$lib/components/ui/command';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as Popover from '$lib/components/ui/popover';
	import { Separator } from '$lib/components/ui/separator';

	import OptInChoice from './opt-in-choice.svelte';

	import { matchingChoices, separated, type Choice, type Choices } from './choices';
	import { formatCents } from './domain/money';
	import { mainRegion } from './focusReturn';
	import { viewportPadding } from './viewportPadding';

	let {
		value = $bindable(''),
		choices,
		placeholder = '',
		shown,
		disabled = false,
		required = false,
		inline = false,
		wrap = false,
		searchLabel = 'Search Categories',
		optIn,
		context,
		onValueChange,
		...trigger
	}: {
		id?: string;
		'aria-label'?: string;
		'aria-invalid'?: boolean | undefined;
		'aria-describedby'?: string | undefined;
		[data: `data-${string}`]: string | undefined;
		value?: string;
		choices: Choices;
		placeholder?: string;
		shown?: string | undefined;
		disabled?: boolean;
		required?: boolean;
		inline?: boolean;
		wrap?: boolean;
		searchLabel?: string;
		optIn?:
			| {
					readonly label: string;
					readonly current?: string | undefined;
					readonly accepts: (value: string) => boolean;
					readonly defaultChecked?: boolean;
			  }
			| undefined;
		context?: { readonly title: string; readonly amount?: string | undefined } | undefined;
		onValueChange?: (value: string, optedIn: boolean) => void;
	} = $props();

	let open = $state(false);
	let everOpened = $state(false);
	let field = $state<HTMLElement | null>(null);
	let fieldName = $state('');
	let search = $state('');
	let highlighted = $state('');
	let searchField = $state<HTMLInputElement | null>(null);
	let list = $state<HTMLElement | null>(null);
	let optedIn = $state(false);

	const flat = $derived(choices.flatMap((entry) => ('group' in entry ? entry.choices : [entry])));
	const chosen = $derived(flat.find((choice) => choice.value === value));
	const matches = $derived(matchingChoices(choices, search));

	const key = (choice: string) => `choice:${choice}`;

	let clearOfTabBar = $state(8);

	function nameOfField() {
		const [label] = field instanceof HTMLButtonElement ? field.labels : [];
		return trigger['aria-label'] ?? label?.textContent.trim() ?? searchLabel;
	}

	function show(seed: string) {
		const tabBar = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
		clearOfTabBar = 8 + (Number.isFinite(tabBar) ? tabBar : 0);
		search = seed;
		optedIn = optIn?.defaultChecked ?? false;
		highlighted = seed === '' && chosen ? key(chosen.value) : '';
		fieldName = nameOfField();
		everOpened = true;
		open = true;
	}

	export function openPicker() {
		if (!disabled) show('');
	}

	function openFromKey(event: KeyboardEvent) {
		if (open || disabled || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			show('');
		} else if (event.key.length === 1 && event.key !== ' ') {
			event.preventDefault();
			show(event.key);
		}
	}

	function centerTheChosen() {
		const viewport = list?.querySelector<HTMLElement>(
			'[data-slot="scroll-area-viewport"], [data-slot="dialog-body"]'
		);
		const item = list?.querySelector<HTMLElement>('[data-slot="command-item"][data-checked]');
		if (!viewport || !item) return;
		const offset = item.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
		viewport.scrollTop += offset - (viewport.clientHeight - item.offsetHeight) / 2;
	}

	function focusOnOpen(event: Event) {
		event.preventDefault();
		centerTheChosen();
		const touch = matchMedia('(pointer: coarse)').matches;
		if (touch && search === '') {
			list?.closest<HTMLElement>('[data-slot="command"]')?.focus({ preventScroll: true });
			return;
		}
		searchField?.focus({ preventScroll: true });
		searchField?.setSelectionRange(search.length, search.length);
	}

	function searchFromList(event: KeyboardEvent) {
		if (event.target === searchField || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key.length !== 1 || event.key === ' ') return;
		event.preventDefault();
		search += event.key;
		searchField?.focus();
	}

	function pick(choice: string) {
		if (!inline) value = choice;
		open = false;
		onValueChange?.(choice, optedIn && optIn?.accepts(choice) === true);
	}
</script>

{#snippet item(choice: Choice, group?: string)}
	<Command.Item
		value={key(choice.value)}
		disabled={choice.disabled ?? false}
		checked={choice.value === value}
		aria-description={choice.cents === undefined
			? undefined
			: `Available ${formatCents(choice.cents)}`}
		onSelect={() => {
			pick(choice.value);
		}}
	>
		<span class="flex items-baseline gap-3">
			<span class="min-w-0 flex-1 break-words">{choice.label}</span>
			{#if group !== undefined && !choice.label.startsWith(group)}
				<span aria-hidden="true" class="max-w-2/5 shrink-0 truncate text-xs text-muted-foreground">
					{group}
				</span>
			{/if}
			{#if choice.cents !== undefined}
				<span
					aria-hidden="true"
					class={['min-w-18 shrink-0 text-right tabular-nums', toneOf(choice.cents)]}
				>
					{formatCents(choice.cents)}
				</span>
			{/if}
		</span>
	</Command.Item>
{/snippet}

{#snippet body(height: 'popover' | 'sheet')}
	<Command.Root
		shouldFilter={false}
		loop
		disableInitialScroll
		bind:value={highlighted}
		onkeydown={searchFromList}
	>
		<Command.Input
			bind:ref={searchField}
			bind:value={search}
			aria-label={searchLabel}
			placeholder="Search"
		/>
		<div class="relative flex min-h-0 flex-1 flex-col">
			<Command.List bind:ref={list} {height} aria-label="Choices">
				{#each matches as entry, index (index)}
					{#if separated(matches, index)}
						<div class="my-1"><Separator decorative /></div>
					{/if}
					{#if 'group' in entry}
						<Command.Group label={entry.group}>
							{#each entry.choices as choice (choice.value)}
								{@render item(choice, entry.group)}
							{/each}
						</Command.Group>
					{:else}
						{@render item(entry)}
					{/if}
				{/each}
			</Command.List>
			{#if matches.length === 0}
				<p
					class={[
						'px-3 py-6 text-center text-sm text-muted-foreground',
						height === 'sheet' && 'absolute inset-x-0 top-0'
					]}
				>
					0 matches
				</p>
			{/if}
		</div>
	</Command.Root>
	{#if optIn}
		<div class="shrink-0 border-t px-3 py-2">
			<OptInChoice bind:checked={optedIn} label={optIn.label} current={optIn.current} />
		</div>
	{/if}
{/snippet}

<Popover.Root
	bind:open
	onOpenChange={(next) => {
		if (next) show('');
	}}
>
	<Popover.Trigger
		{...trigger}
		bind:ref={field}
		{disabled}
		aria-required={required}
		data-placeholder={chosen === undefined && shown === undefined ? '' : undefined}
		onkeydown={openFromKey}
		variant={inline ? 'category' : 'field'}
		wrap={wrap && !inline}
	>
		<span
			class={[
				inline || wrap ? 'min-w-0 break-words' : 'min-w-0 truncate',
				(wrap || inline) && 'whitespace-normal'
			]}
		>
			{shown ?? chosen?.label ?? placeholder}
		</span>
		<ChevronDownIcon
			aria-hidden="true"
			class={['shrink-0 text-muted-foreground', inline ? 'size-3' : 'size-4']}
		/>
	</Popover.Trigger>
	{#if !phone.current}
		<Popover.Content
			size="wide"
			collisionPadding={{ top: 8, right: 8, left: 8, bottom: clearOfTabBar }}
			onOpenAutoFocus={focusOnOpen}
		>
			{@render body('popover')}
		</Popover.Content>
	{/if}
</Popover.Root>

{#if phone.current && everOpened}
	<Dialog.Root bind:open>
		<Dialog.Content
			side="bottom"
			layout="sheet"
			aria-label={fieldName}
			returnFocus={{ opener: (opened) => opened ?? field, fallback: mainRegion }}
			onOpenAutoFocus={focusOnOpen}
			{@attach viewportPadding}
		>
			{#snippet bar()}
				<div class="flex items-baseline justify-between gap-3">
					<span class="min-w-0 truncate font-medium">{context?.title ?? fieldName}</span>
					{#if context?.amount !== undefined}
						<span class="shrink-0 tabular-nums">{context.amount}</span>
					{/if}
				</div>
			{/snippet}
			{@render body('sheet')}
		</Dialog.Content>
	</Dialog.Root>
{/if}
