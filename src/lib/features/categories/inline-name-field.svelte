<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { on } from 'svelte/events';

	import { Input } from '$lib/components/ui/input';
	import { keepReasonInView } from '$lib/shared/refusalInView';

	let {
		name,
		refusal,
		label,
		class: className,
		onopened,
		oncommit,
		onleave
	}: {
		name: string;
		refusal: string;
		label: string;
		class: string;
		onopened: () => void;
		oncommit: (name: string) => void;
		onleave: () => void;
	} = $props();

	let draft = $state(untrack(() => name));
	let error = $state(untrack(() => refusal));
	const errorId = $props.id();
	const open = new AbortController();
	let pressing = false;

	onMount(() => {
		onopened();
		const press = (event: PointerEvent) => {
			pressing = event.type === 'pointerdown';
		};
		const stops = (['pointerdown', 'pointerup', 'pointercancel'] as const).map((type) =>
			on(window, type, press, { capture: true })
		);
		return () => {
			for (const stop of stops) stop();
		};
	});

	export function refuse(message: string) {
		error = message;
	}

	function decideWhenThePressEnds(decide: () => void) {
		if (!pressing) {
			decide();
			return;
		}
		const ended = new AbortController();
		for (const type of ['pointerup', 'pointercancel'] as const) {
			on(
				window,
				type,
				() => {
					ended.abort();
					decide();
				},
				{ signal: AbortSignal.any([ended.signal, open.signal]) }
			);
		}
	}

	function commit(): boolean {
		const next = draft.trim();
		if (next === '') {
			error = 'Name: Required';
			return false;
		}
		open.abort();
		oncommit(next);
		return true;
	}

	function commitOnceFocusHasLeft(input: HTMLInputElement) {
		if (open.signal.aborted) return;
		decideWhenThePressEnds(() =>
			setTimeout(() => {
				if (open.signal.aborted) return;
				if (document.hasFocus() && document.activeElement === input) return;
				commit();
			})
		);
	}

	function keydown(event: KeyboardEvent) {
		if (event.key === 'Enter') {
			event.preventDefault();
			if (commit()) onleave();
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			open.abort();
			onleave();
		}
	}
</script>

<div class={['min-w-0 flex-1', className]}>
	<Input
		value={draft}
		oninput={(event: Event & { currentTarget: HTMLInputElement }) => {
			draft = event.currentTarget.value;
			error = '';
		}}
		onblur={(event: FocusEvent & { currentTarget: HTMLInputElement }) => {
			commitOnceFocusHasLeft(event.currentTarget);
		}}
		onkeydown={keydown}
		aria-label={label}
		aria-invalid={error ? true : undefined}
		aria-describedby={error ? errorId : undefined}
		autocomplete="off"
		{@attach (node: HTMLInputElement) => {
			node.focus();
			node.select();
		}}
	/>
	{#if error}<p
			id={errorId}
			role="alert"
			class="mt-1 text-sm text-destructive"
			{@attach keepReasonInView}
		>
			{error}
		</p>{/if}
</div>
