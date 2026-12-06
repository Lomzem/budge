<script lang="ts">
	import { tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import type { Id } from '$convex/_generated/dataModel';
	import { getBudgetMonth } from '$lib/budget.svelte';
	import { Input } from '$lib/components/ui/input';
	import {
		formatAssignmentIntent,
		formatCents,
		parseAssigned,
		parseAssignmentIntent
	} from '$lib/domain/money';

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

	const budget = getBudgetMonth();
	const shown = (cents: number) => formatCents(cents).replace('$', '');
	const edit = $derived(budget.assignmentEdit(month, categoryId));
	const base = $derived(edit?.amount ?? amount);
	const refused = $derived(edit?.status === 'refused');
	const pendingMutation = $derived(budget.hasPendingBudgetMutation(month, categoryId));
	const queued = $derived(budget.queuedAssignment(month, categoryId));
	const busy = $derived(edit?.status === 'saving' || pendingMutation || queued !== undefined);

	let draft: string | null = $state(null);
	let replaceQueued = false;
	let invalid = $state(false);
	const touch = new MediaQuery('(pointer: coarse)', false);
	const invalidMessage = $derived(
		touch.current
			? 'Enter an amount, such as 120.00, 100+20, or +5 to add.'
			: 'Enter an amount, such as 120.00, 100+20, or +5 to add. Escape puts back the saved amount.'
	);
	const invalidHint = $derived(
		touch.current ? 'Try 120.00, 100+20 or +5.' : 'Try 120.00, 100+20 or +5. Esc restores.'
	);
	const errorId = $props.id();
	let field: HTMLInputElement | null = $state(null);

	const read = () => draft ?? (queued === undefined ? shown(base) : formatAssignmentIntent(queued));
	const write = (typed: string) => {
		draft = typed;
	};

	function clearDraft() {
		draft = null;
		replaceQueued = false;
	}

	function beforeInput(event: InputEvent) {
		if (draft !== null || queued === undefined) return;
		const target = event.currentTarget as HTMLInputElement;
		const allSelected = target.selectionStart === 0 && target.selectionEnd === target.value.length;
		if (!allSelected) replaceQueued = true;
	}

	function start(event: FocusEvent) {
		(event.currentTarget as HTMLInputElement).select();
	}

	function settle(retry = false): number | undefined {
		if (draft === null && !(retry && refused)) return base;
		if (pendingMutation) {
			if (draft === null) return undefined;
			const intent = parseAssignmentIntent(draft);
			if (
				intent === undefined ||
				!budget.queueAssignment(month, categoryId, intent, base, replaceQueued)
			) {
				invalid = true;
				return undefined;
			}
			invalid = false;
			return base;
		}
		const cents = draft === null ? base : parseAssigned(draft, base);
		if (cents === undefined) {
			invalid = true;
			return undefined;
		}
		invalid = false;
		if (refused && cents === amount) {
			budget.discardRefusedAssignment(month, categoryId);
			return cents;
		}
		if (cents !== base || refused) void budget.setAssigned(month, categoryId, cents);
		return cents;
	}

	function commit() {
		if (settle() !== undefined) clearDraft();
	}

	function retry() {
		if (pendingMutation) return;
		field?.focus();
		if (settle(true) !== undefined) clearDraft();
	}

	function restore() {
		invalid = false;
		clearDraft();
		budget.cancelQueuedAssignment(month, categoryId);
		budget.discardRefusedAssignment(month, categoryId);
		field?.focus();
		if (field) void reselect(field);
	}

	async function reselect(target: HTMLInputElement) {
		await tick();
		target.select();
	}

	function following(target: HTMLInputElement, step: 1 | -1, scope: ParentNode | null) {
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
			const cents = settle(true);
			if (cents === undefined) {
				void reselect(target);
				return;
			}
			const next = following(target, 1, target.closest('table'));
			if (next === undefined) {
				clearDraft();
				void reselect(target);
				return;
			}
			clearDraft();
			next.focus();
		}
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			const next = following(target, event.key === 'ArrowDown' ? 1 : -1, document);
			if (next === undefined) return;
			event.preventDefault();
			if (draft !== null) {
				if (settle() === undefined) return;
				clearDraft();
			}
			next.focus();
		}
		if (event.key === 'Escape' && (invalid || refused || draft !== null || queued !== undefined)) {
			event.stopPropagation();
			invalid = false;
			clearDraft();
			budget.cancelQueuedAssignment(month, categoryId);
			budget.discardRefusedAssignment(month, categoryId);
			void reselect(target);
		}
	}
</script>

<div class="ml-auto w-26 text-right tabular-nums sm:w-28">
	<div class="relative">
		<div class="*:text-right *:tabular-nums max-sm:*:px-2">
			<Input
				variant={quiet ? 'cell' : 'default'}
				bind:ref={field}
				bind:value={read, write}
				onbeforeinput={beforeInput}
				onfocus={start}
				onblur={commit}
				onkeydown={keydown}
				aria-label={label}
				aria-busy={busy || undefined}
				aria-invalid={invalid || refused ? true : undefined}
				aria-describedby={invalid || refused ? errorId : undefined}
				inputmode="decimal"
				autocomplete="off"
				aria-keyshortcuts="ArrowUp ArrowDown"
				data-assigned
			/>
		</div>
		{#if busy}
			<span
				aria-hidden="true"
				class="pointer-events-none absolute right-0.5 bottom-0.5 left-0.5 h-0.5 overflow-hidden rounded-full bg-muted-foreground/20"
			>
				<span
					class="block h-full w-1/2 animate-pulse bg-primary motion-reduce:w-full motion-reduce:animate-none"
				></span>
			</span>
		{/if}
	</div>
	{#if invalid}
		<span id={errorId} role="alert" class="sr-only">{invalidMessage}</span>
		<span
			{@attach (node: HTMLElement) => {
				node.scrollIntoView({ block: 'nearest' });
			}}
			aria-hidden="true"
			class="mt-1 block text-xs whitespace-normal text-destructive max-sm:px-2">{invalidHint}</span
		>
	{:else if refused}
		<span id={errorId} role="alert" class="mt-1 block text-xs text-destructive max-sm:px-2"
			>Not saved</span
		>
		<div
			class="flex flex-wrap justify-end gap-x-3 max-sm:px-2 pointer-coarse:flex-col pointer-coarse:items-end"
		>
			<button
				type="button"
				aria-label="Retry {label}"
				aria-disabled={pendingMutation || undefined}
				class="min-h-7 rounded-sm text-xs font-semibold text-destructive underline underline-offset-4 aria-disabled:pointer-events-none aria-disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:w-full pointer-coarse:text-right"
				onpointerdown={(event) => {
					event.preventDefault();
				}}
				onclick={retry}>Retry</button
			>
			<button
				type="button"
				aria-label="Restore {label}"
				class="min-h-7 rounded-sm text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:w-full pointer-coarse:text-right"
				onpointerdown={(event) => {
					event.preventDefault();
				}}
				onclick={restore}>Restore</button
			>
		</div>
	{/if}
</div>
