<script lang="ts">
	import { tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';

	import type { Id } from '$convex/_generated/dataModel';
	import { getBudgetMonth } from '$lib/budget.svelte';
	import NumericAccessoryBar from '$lib/components/numeric-accessory-bar.svelte';
	import { Input } from '$lib/components/ui/input';
	import {
		type AssignmentIntent,
		formatAssignmentIntent,
		formatCents,
		insertOperator,
		type Operator,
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
	const pending = $derived(pendingMutation || queued !== undefined);
	const busy = $derived(edit?.status === 'saving' || pending);

	let draft: {
		text: string;
		absolute?: boolean | undefined;
		pendingBase?: string | undefined;
		prior?: AssignmentIntent | undefined;
	} | null = $state(null);
	let focused = $state(false);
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

	const read = () =>
		draft?.text ?? (queued === undefined ? shown(base) : formatAssignmentIntent(queued));
	const write = (text: string) => {
		const prior = draft === null ? queued : draft.prior;
		if (text === '') draft = { text, prior };
		else if (prior) draft = /^[+−-]/.test(text.trimStart()) ? { text, prior } : { text };
		else draft = { ...draft, text };
		if (queued !== undefined) budget.cancelQueuedAssignment(month, categoryId);
	};

	const expression = $derived.by(() => {
		if (!draft) return null;
		const { text, pendingBase } = draft;
		if (pendingBase && text.startsWith(pendingBase)) {
			const suffix = text.slice(pendingBase.length);
			if (/^[+−-]/.test(suffix)) return { text: suffix, absolute: false, prior: undefined };
		}
		return draft;
	});
	const result = $derived(
		expression === null
			? base
			: parseAssigned(expression.text, base, expression.absolute, expression.prior)
	);
	const preview = $derived(
		!pending && expression && /[+−-]/.test(expression.text) ? result : undefined
	);

	function beginEdit(target: HTMLInputElement, replace: boolean) {
		if (replace) {
			if (draft) draft = { text: target.value, prior: draft.prior };
			return;
		}
		if (draft !== null) return;
		draft = {
			text: target.value,
			pendingBase: pendingMutation && queued === undefined ? target.value : undefined,
			absolute: queued === undefined ? base < 0 : queued.kind === 'set'
		};
	}

	async function operator(op: Operator) {
		const target = field;
		if (!target) return;
		beginEdit(target, false);
		const { value, caret } = insertOperator(
			target.value,
			target.selectionStart ?? 0,
			target.selectionEnd ?? 0,
			op
		);
		write(value);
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
		beginEdit(target, allSelected);
	}

	function start(event: FocusEvent) {
		focused = true;
		(event.currentTarget as HTMLInputElement).select();
	}

	function settle(retry = false): number | undefined {
		if (expression === null && !(retry && refused)) return base;
		if (pending) {
			if (expression === null) return undefined;
			const intent = parseAssignmentIntent(
				expression.text,
				base,
				expression.absolute,
				expression.prior
			);
			if (intent === undefined || !budget.queueAssignment(month, categoryId, intent, base)) {
				invalid = true;
				return undefined;
			}
			invalid = false;
			return base;
		}
		const cents = result;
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
		focused = false;
		if (settle() !== undefined) draft = null;
	}

	function retry() {
		if (pending) return;
		field?.focus();
		if (settle(true) !== undefined) draft = null;
	}

	function restore() {
		invalid = false;
		draft = null;
		budget.cancelQueuedAssignment(month, categoryId);
		budget.discardRefusedAssignment(month, categoryId);
		field?.focus();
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
			const cents = settle(true);
			if (cents === undefined) {
				void reselect(target);
				return;
			}
			const next = following(target, 1);
			if (next === undefined) {
				draft = null;
				void reselect(target);
				return;
			}
			draft = null;
			next.focus();
		}
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			const next = following(target, event.key === 'ArrowDown' ? 1 : -1);
			if (next === undefined) return;
			event.preventDefault();
			if (draft !== null) {
				if (settle() === undefined) return;
				draft = null;
			}
			next.focus();
		}
		if (event.key === 'Escape' && (invalid || refused || draft !== null || queued !== undefined)) {
			event.stopPropagation();
			invalid = false;
			draft = null;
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
	{#if focused && touch.current && field}
		<NumericAccessoryBar {field} onoperator={operator} {preview} />
	{/if}
	{#if invalid}
		<span id={errorId} role="alert" class="sr-only">{invalidMessage}</span>
		<span
			{@attach (node: HTMLElement) => {
				node.scrollIntoView({ block: 'nearest' });
			}}
			aria-hidden="true"
			class="mt-1 block text-xs whitespace-normal text-destructive max-sm:px-2"
		>
			{invalidHint}
		</span>
	{:else if refused}
		<span id={errorId} role="alert" class="mt-1 block text-xs text-destructive max-sm:px-2">
			Not saved
		</span>
		<div
			class="flex flex-wrap justify-end gap-x-3 max-sm:px-2 pointer-coarse:flex-col pointer-coarse:items-end"
		>
			<button
				type="button"
				aria-label="Retry {label}"
				aria-disabled={pending || undefined}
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
