<script lang="ts" module>
	import { MediaQuery } from 'svelte/reactivity';

	const phone = new MediaQuery('(max-width: 639px)', false);
</script>

<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';

	import * as Dialog from '$lib/components/ui/dialog';
	import * as Popover from '$lib/components/ui/popover';

	import CategoryList from './category-list.svelte';
	import type { Choices } from './choices';
	import { mainRegion } from './focusReturn';
	import OptInChoice from './opt-in-choice.svelte';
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
	let seed = $state('');
	let openings = $state(0);
	let list = $state<{ takeFocus: () => void }>();
	let optedIn = $state(false);

	const flat = $derived(choices.flatMap((entry) => ('group' in entry ? entry.choices : [entry])));
	const chosen = $derived(flat.find((choice) => choice.value === value));

	let clearOfTabBar = $state(8);

	function nameOfField() {
		const [label] = field instanceof HTMLButtonElement ? field.labels : [];
		return trigger['aria-label'] ?? label?.textContent.trim() ?? searchLabel;
	}

	function show(typed: string) {
		const tabBar = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
		clearOfTabBar = 8 + (Number.isFinite(tabBar) ? tabBar : 0);
		seed = typed;
		openings += 1;
		optedIn = optIn?.defaultChecked ?? false;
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

	function focusOnOpen(event: Event) {
		event.preventDefault();
		list?.takeFocus();
	}

	function pick(choice: string) {
		if (!inline) value = choice;
		open = false;
		onValueChange?.(choice, optedIn && optIn?.accepts(choice) === true);
	}
</script>

{#snippet body(height: 'popover' | 'sheet')}
	<CategoryList
		bind:this={list}
		{choices}
		value={chosen?.value}
		{searchLabel}
		{height}
		{seed}
		start={seed === '' ? chosen?.value : undefined}
		subject={openings}
		onpick={pick}
	/>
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
				(wrap || inline) && 'whitespace-normal',
				inline && 'max-sm:truncate'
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
