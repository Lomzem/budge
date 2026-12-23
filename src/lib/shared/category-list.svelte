<script lang="ts" module>
	function toneOf(cents: number) {
		if (cents < 0) return 'text-destructive';
		return cents > 0 ? 'text-funded' : 'text-muted-foreground';
	}

	const key = (choice: string) => `choice:${choice}`;
</script>

<script lang="ts">
	import { untrack } from 'svelte';

	import * as Command from '$lib/components/ui/command';
	import { Separator } from '$lib/components/ui/separator';

	import { matchingChoices, separated, type Choice, type Choices } from './choices';
	import { formatCents } from './domain/money';

	let {
		choices,
		value,
		searchLabel,
		height,
		seed = '',
		start,
		subject,
		onpick
	}: {
		choices: Choices;
		value: string | undefined;
		searchLabel: string;
		height: 'popover' | 'sheet' | 'fill';
		seed?: string;
		start?: string | undefined;
		subject?: unknown;
		onpick: (value: string) => void;
	} = $props();

	const opened = $derived(subject);
	const opening = $derived({ subject: opened, ...untrack(() => ({ seed, start })) });
	let search = $derived(opening.seed);
	let highlighted = $derived(opening.start === undefined ? '' : key(opening.start));
	let root = $state<HTMLElement | null>(null);
	let searchField = $state<HTMLInputElement | null>(null);
	let list = $state<HTMLElement | null>(null);

	const matches = $derived(matchingChoices(choices, search));

	function centerTheChosen() {
		const viewport = list?.querySelector<HTMLElement>(
			'[data-slot="scroll-area-viewport"], [data-slot="dialog-body"]'
		);
		const item = list?.querySelector<HTMLElement>('[data-slot="command-item"][data-checked]');
		if (!viewport || !item) return;
		const offset = item.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
		viewport.scrollTop += offset - (viewport.clientHeight - item.offsetHeight) / 2;
	}

	export function takeFocus() {
		centerTheChosen();
		if (search === '' && matchMedia('(pointer: coarse)').matches) {
			root?.focus({ preventScroll: true });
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
			onpick(choice.value);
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

<Command.Root
	bind:ref={root}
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
					height !== 'popover' && 'absolute inset-x-0 top-0'
				]}
			>
				0 matches
			</p>
		{/if}
	</div>
</Command.Root>
