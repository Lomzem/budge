<script lang="ts">
	import DeleteIcon from '@lucide/svelte/icons/delete';
	import type { Attachment } from 'svelte/attachments';
	import { on } from 'svelte/events';

	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { formatCents } from '$lib/shared/domain/money';
	import { mainRegion } from '$lib/shared/focusReturn';

	import { getAssignedKeypad } from './assigned-keypad.svelte';
	import { displayed, keypadKeyFor, type KeypadKey } from './domain/keypad';
	import SavingLine from './saving-line.svelte';

	const keypad = getAssignedKeypad();

	const KEYS: readonly {
		readonly key: KeypadKey;
		readonly name: string;
		readonly sign?: string;
	}[] = [
		{ key: '7', name: '7' },
		{ key: '8', name: '8' },
		{ key: '9', name: '9' },
		{ key: '/', name: 'Divide', sign: '÷' },
		{ key: '4', name: '4' },
		{ key: '5', name: '5' },
		{ key: '6', name: '6' },
		{ key: '*', name: 'Multiply', sign: '×' },
		{ key: '1', name: '1' },
		{ key: '2', name: '2' },
		{ key: '3', name: '3' },
		{ key: '−', name: 'Subtract', sign: '−' },
		{ key: '.', name: 'Decimal point', sign: '.' },
		{ key: '0', name: '0' },
		{ key: 'delete', name: 'Delete' },
		{ key: '+', name: 'Add', sign: '+' },
		{ key: 'clear', name: 'Clear', sign: 'C' }
	];

	let cancelButton: HTMLElement | null = $state(null);
	let doneButton: HTMLElement | null = $state(null);
	let lastCategoryId: string | undefined;
	const categoryId = $derived(keypad.editing?.target.categoryId);

	const projected = $derived.by(() => {
		if (keypad.editing === null) return 0;
		const { editor, category } = keypad.editing;
		const { result, fresh, pending } = editor;
		if (fresh || pending || result === undefined) return category.available;
		return category.available + result - category.assigned;
	});

	function press(key: KeypadKey) {
		keypad.editing?.editor.press(key);
	}

	const MOVES: Readonly<Partial<Record<string, () => boolean>>> = {
		Enter: () => (!keypad.retries && keypad.hasNext ? keypad.next() : keypad.done()),
		ArrowDown: () => keypad.next(),
		ArrowUp: () => keypad.previous()
	};

	function keydown(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const { target } = event;
		if (event.key === 'Enter' && (target === cancelButton || target === doneButton)) return;
		const key = keypadKeyFor(event.key);
		const move = Object.hasOwn(MOVES, event.key) ? MOVES[event.key] : undefined;
		if (key === undefined && move === undefined) return;
		event.preventDefault();
		if (key !== undefined) press(key);
		else if (event.key !== 'Enter' || !event.repeat) move?.();
	}

	function keepFocus(event: MouseEvent) {
		event.preventDefault();
	}

	function onTouch(run: () => void): Attachment<HTMLElement> {
		return (button) => {
			const letGo = () => {
				button.removeAttribute('data-pressed');
			};
			const stops = [
				on(
					button,
					'touchstart',
					(event) => {
						event.preventDefault();
						button.setAttribute('data-pressed', '');
						run();
					},
					{ passive: false }
				),
				on(button, 'touchend', letGo),
				on(button, 'touchcancel', letGo)
			];
			return () => {
				for (const stop of stops) stop();
			};
		};
	}

	function cellOf(categoryId: string | undefined) {
		return [...document.querySelectorAll<HTMLElement>(`[data-assigned="${categoryId ?? ''}"]`)]
			.filter((cell) => cell.checkVisibility())
			.at(-1);
	}

	const followsTheCell: Attachment = () => {
		if (categoryId === undefined) return;
		lastCategoryId = categoryId;
		const cell = cellOf(categoryId);
		(cell?.closest('tr') ?? cell)?.scrollIntoView({ block: 'nearest' });
	};

	const leavesBeforeTheTappedControlActs: Attachment = (dock) =>
		on(
			document,
			'click',
			({ target }) => {
				if (!(target instanceof Element) || dock.contains(target)) return;
				if (target.closest('[data-assigned]') !== null) return;
				if (
					target.closest('[data-assigned-restore]')?.getAttribute('data-assigned-restore') ===
					categoryId
				)
					keypad.cancel();
				else keypad.leave();
			},
			{ capture: true }
		);
</script>

{#snippet keyButton(key: KeypadKey, name: string, sign: string)}
	<Button
		variant={/^[\d.]$/.test(key) ? 'secondary' : 'outline'}
		size="keypad"
		aria-label={name}
		onmousedown={keepFocus}
		onclick={() => {
			press(key);
		}}
		{@attach onTouch(() => {
			press(key);
		})}
	>
		{#if key === 'delete'}<DeleteIcon aria-hidden="true" />{:else}{sign}{/if}
	</Button>
{/snippet}

{#snippet readout({ editor }: NonNullable<typeof keypad.editing>)}
	{@const invalid = editor.invalid || editor.result === undefined}
	<div class="relative flex flex-col justify-end px-2 pb-2 tabular-nums">
		<div class="flex justify-end overflow-hidden text-lg text-muted-foreground">
			<span
				class={[
					'shrink-0 rounded-sm px-1 whitespace-nowrap',
					editor.fresh && 'bg-selected-tint text-foreground'
				]}
			>
				{displayed(editor.entry)}
			</span>
		</div>
		<div
			class="flex min-h-9 justify-end overflow-hidden px-1 text-2xl font-semibold whitespace-nowrap"
		>
			{#if invalid}<p role="alert" class="text-destructive">Invalid amount</p>{/if}
			<output aria-live="polite" class={{ 'text-destructive': editor.fresh && editor.refused }}>
				{#if editor.fresh && editor.refused}
					Not saved
				{:else if editor.result !== undefined && !invalid}
					= {formatCents(editor.result)}
				{/if}
			</output>
		</div>
		{#if editor.busy}<SavingLine />{/if}
	</div>
{/snippet}

<Dialog.Root
	bind:open={
		() => keypad.editing !== null,
		(open) => {
			if (!open) keypad.leave();
		}
	}
>
	<Dialog.Content
		layout="dock"
		aria-label="Assigned for {keypad.editing?.category.name ?? ''}"
		returnFocus={{ opener: () => cellOf(lastCategoryId), fallback: mainRegion }}
		onkeydown={keydown}
		onEscapeKeydown={(event: KeyboardEvent) => {
			event.preventDefault();
			keypad.cancel();
		}}
		onInteractOutside={(event: PointerEvent) => {
			event.preventDefault();
		}}
		{@attach followsTheCell}
		{@attach leavesBeforeTheTappedControlActs}
	>
		{#if keypad.editing}
			{@const { category, target } = keypad.editing}
			<div class="grid px-2 pb-2 landscape:grid-cols-2 landscape:gap-x-2 landscape:pt-2">
				<div class="flex min-w-0 flex-col justify-between">
					<div class="flex h-11 items-center gap-2">
						<div class="-ml-1 flex">
							<Button
								bind:ref={cancelButton}
								variant="ghost"
								onclick={() => {
									keypad.cancel();
								}}
							>
								Cancel
							</Button>
						</div>
						<span class="min-w-0 flex-1 truncate font-semibold">{category.name}</span>
						<span class="pr-3 whitespace-nowrap tabular-nums">
							<span class="text-xs text-muted-foreground">Available</span>
							<span class={['font-medium', projected < 0 && 'text-destructive']}>
								{formatCents(projected)}
							</span>
						</span>
					</div>
					{@render readout(keypad.editing)}
				</div>
				<div class="grid grid-cols-4 gap-1">
					{#each KEYS as { key, name, sign } (key)}
						{@render keyButton(key, name, sign ?? name)}
					{/each}
					{#if target.inTable}
						<Button
							variant="outline"
							size="keypad"
							aria-disabled={!keypad.hasNext || undefined}
							onmousedown={keepFocus}
							onclick={() => keypad.next()}
							{@attach onTouch(() => keypad.next())}
						>
							Next
						</Button>
					{/if}
					<div class={target.inTable ? 'col-span-2' : 'col-span-3'}>
						<Button
							bind:ref={doneButton}
							size="keypad"
							onmousedown={keepFocus}
							onclick={() => keypad.done()}
							{@attach onTouch(() => keypad.done())}
						>
							{keypad.retries ? 'Retry' : 'Done'}
						</Button>
					</div>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
