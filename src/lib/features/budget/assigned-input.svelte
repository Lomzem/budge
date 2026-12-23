<script lang="ts">
	import { tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import type { Id } from '$convex/_generated/dataModel';
	import { getAssignedKeypad } from './assigned-keypad.svelte';
	import { AssignmentEditor } from './assignment-editor.svelte';
	import { getBudgetMonth } from './budget.svelte';
	import SavingLine from './saving-line.svelte';
	import { Input } from '$lib/components/ui/input';
	import { insertOperator, type Operator } from '$lib/shared/domain/money';

	let {
		amount,
		label,
		quiet = false,
		month,
		categoryId
	}: {
		amount: number;
		label: string;
		quiet?: boolean;
		month: string;
		categoryId: Id<'categories'>;
	} = $props();

	const editor = new AssignmentEditor(getBudgetMonth(), () => ({ amount, month, categoryId }));
	const keypad = getAssignedKeypad();
	const touch = new MediaQuery('(pointer: coarse)', false);
	const usesKeypad = $derived(touch.current && editor.fresh);
	const errorId = $props.id();
	let field: HTMLInputElement | null = $state(null);
	let trigger: HTMLButtonElement | null = $state(null);

	async function operator(op: Operator) {
		const target = field;
		if (!target) return;
		editor.beginAppending(target.value);
		const { value, caret } = insertOperator(
			target.value,
			target.selectionStart ?? 0,
			target.selectionEnd ?? 0,
			op
		);
		editor.type(value);
		await tick();
		target.setSelectionRange(caret, caret);
	}

	function beforeInput(event: InputEvent) {
		const target = event.currentTarget as HTMLInputElement;
		const allSelected = target.selectionStart === 0 && target.selectionEnd === target.value.length;
		const op = event.data;
		if (
			!allSelected &&
			event.cancelable &&
			event.inputType === 'insertText' &&
			(op === '+' || op === '-' || op === '−')
		) {
			event.preventDefault();
			void operator(op);
			return;
		}
		if (allSelected) editor.beginReplacing(target.value);
		else editor.beginAppending(target.value);
	}

	function start(event: FocusEvent) {
		(event.currentTarget as HTMLInputElement).select();
	}

	function retry() {
		if (editor.pending) return;
		(field ?? trigger)?.focus();
		editor.retry();
	}

	function restore() {
		editor.restore();
		(field ?? trigger)?.focus();
		if (field) void reselect(field);
	}

	async function reselect(target: HTMLInputElement) {
		await tick();
		target.select();
	}

	function following(target: HTMLInputElement, step: 1 | -1) {
		const scope = target.closest('table, [role="dialog"]');
		if (scope === null) return undefined;
		const all = [...scope.querySelectorAll<HTMLInputElement>('input[data-assigned]')].filter(
			(other) => other.checkVisibility()
		);
		const index = all.indexOf(target) + step;
		return index < 0 ? undefined : all[index];
	}

	function keydown(event: KeyboardEvent) {
		const target = event.currentTarget as HTMLInputElement;
		if (event.key === 'Enter') {
			event.preventDefault();
			const next = editor.settle(true) ? following(target, 1) : undefined;
			if (next === undefined) void reselect(target);
			else next.focus();
		}
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			const next = following(target, event.key === 'ArrowDown' ? 1 : -1);
			if (next === undefined) return;
			event.preventDefault();
			if (editor.settle()) next.focus();
		}
		if (event.key === 'Escape' && editor.restorable) {
			event.stopPropagation();
			editor.restore();
			void reselect(target);
		}
	}
</script>

<div class="ml-auto w-26 text-right tabular-nums sm:w-28">
	<div class="relative">
		{#if usesKeypad}
			<button
				bind:this={trigger}
				type="button"
				data-assigned={categoryId}
				class={[
					'h-11 w-full rounded-md border px-3 py-1 text-right text-base tabular-nums active:bg-pressed aria-busy:border-dashed aria-busy:border-muted-foreground/60 aria-busy:text-muted-foreground aria-expanded:border-ring aria-expanded:bg-selected-tint data-refused:border-destructive max-sm:px-2',
					quiet ? 'border-transparent' : 'border-input bg-card'
				]}
				aria-haspopup="dialog"
				aria-expanded={keypad.isEditing({ month, categoryId })}
				aria-label={label}
				aria-busy={editor.busy || undefined}
				data-refused={editor.refused ? '' : undefined}
				aria-describedby={editor.refused ? `${errorId}-amount ${errorId}` : `${errorId}-amount`}
				onclick={() => keypad.open({ month, categoryId, inTable: quiet })}
				onmousedown={(event) => {
					if (keypad.editing !== null) event.preventDefault();
				}}
			>
				<span id="{errorId}-amount">{editor.text}</span>
			</button>
		{:else}
			<div class="*:text-right *:tabular-nums max-sm:*:px-2">
				<Input
					variant={quiet ? 'cell' : 'default'}
					bind:ref={field}
					bind:value={
						() => editor.text,
						(text: string) => {
							editor.type(text);
						}
					}
					onbeforeinput={beforeInput}
					onfocus={start}
					onblur={() => editor.settle()}
					onkeydown={keydown}
					aria-label={label}
					aria-busy={editor.busy || undefined}
					aria-invalid={editor.invalid || editor.refused ? true : undefined}
					aria-describedby={editor.invalid || editor.refused ? errorId : undefined}
					inputmode="decimal"
					placeholder="0.00"
					autocomplete="off"
					aria-keyshortcuts="ArrowUp ArrowDown"
					data-assigned={categoryId}
				/>
			</div>
		{/if}
		{#if editor.busy}<SavingLine />{/if}
	</div>
	{#if editor.invalid}
		<span
			id={errorId}
			role="alert"
			{@attach (node: HTMLElement) => {
				node.scrollIntoView({ block: 'nearest' });
			}}
			class="mt-1 block text-xs whitespace-normal text-destructive max-sm:px-2"
		>
			<span class="block">Invalid amount</span>
			<span class="block">Format: 120.00, 100+20, +5</span>
		</span>
	{:else if editor.refused}
		<span id={errorId} role="alert" class="mt-1 block text-xs text-destructive max-sm:px-2">
			Not saved
		</span>
		<div
			class="flex flex-wrap justify-end gap-x-3 max-sm:px-2 pointer-coarse:flex-col pointer-coarse:items-end"
		>
			<button
				type="button"
				aria-label="Retry {label}"
				aria-disabled={editor.pending || undefined}
				class="min-h-7 rounded-sm text-xs font-semibold text-destructive underline underline-offset-4 aria-disabled:pointer-events-none aria-disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:w-full pointer-coarse:text-right"
				onpointerdown={(event) => {
					event.preventDefault();
				}}
				onclick={retry}
			>
				Retry
			</button>
			<button
				type="button"
				data-assigned-restore={categoryId}
				aria-label="Restore {label}"
				class="min-h-7 rounded-sm text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:w-full pointer-coarse:text-right"
				onpointerdown={(event) => {
					event.preventDefault();
				}}
				onclick={restore}
			>
				Restore
			</button>
		</div>
	{/if}
</div>
