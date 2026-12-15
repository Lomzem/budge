<script lang="ts">
	import { Button } from '$lib/components/ui/button';
	import { formatCents, type Operator } from '$lib/domain/money';

	let {
		field,
		onoperator,
		preview,
		ontoggle
	}: { field: HTMLInputElement } & (
		| {
				onoperator: (operator: Operator) => Promise<void>;
				preview: number | undefined;
				ontoggle?: never;
		  }
		| { onoperator?: never; preview?: never; ontoggle: () => Promise<void> }
	) = $props();

	function holdPaddingDuringPress(body: HTMLElement) {
		const padding = body.style.paddingBottom;
		const listeners = new AbortController();
		const options = { capture: true, signal: listeners.signal };
		let pressing = false;
		let detached = false;

		function restore() {
			listeners.abort();
			body.style.paddingBottom = padding;
		}

		function press({ button, target }: MouseEvent) {
			pressing = button === 0 && target instanceof Element && target.closest('button') !== null;
		}

		function release() {
			pressing = false;
			if (detached) restore();
		}

		body.addEventListener('mousedown', press, options);
		window.addEventListener('mouseup', release, options);
		window.addEventListener('pointercancel', release, options);
		window.addEventListener('blur', release, { signal: listeners.signal });
		return () => {
			detached = true;
			if (!pressing) restore();
		};
	}

	function dock(bar: HTMLElement) {
		const viewport = window.visualViewport;
		const body = field.closest<HTMLElement>('[data-slot="dialog-body"]');
		const restorePadding = body && holdPaddingDuringPress(body);
		if ('showPopover' in bar) bar.showPopover();
		function position() {
			if (!viewport) return;
			bar.style.width = `${String(viewport.width)}px`;
			bar.style.left = `${String(viewport.offsetLeft)}px`;
			bar.style.top = `${String(viewport.offsetTop + viewport.height - bar.offsetHeight)}px`;
		}
		function reveal() {
			position();
			const limit = bar.getBoundingClientRect().top - 8;
			if (body)
				body.style.paddingBottom = `${String(Math.max(0, body.getBoundingClientRect().bottom - limit))}px`;
			const over = field.getBoundingClientRect().bottom - limit;
			if (over > 0) (body ?? window).scrollBy(0, over);
		}
		reveal();
		viewport?.addEventListener('resize', reveal);
		viewport?.addEventListener('scroll', position);
		window.addEventListener('scroll', position);
		return () => {
			viewport?.removeEventListener('resize', reveal);
			viewport?.removeEventListener('scroll', position);
			window.removeEventListener('scroll', position);
			restorePadding?.();
		};
	}

	function keepFocus(event: PointerEvent) {
		event.preventDefault();
		event.stopPropagation();
	}
</script>

{#snippet key(label: string, symbol: string, press: () => Promise<void>)}
	<Button
		type="button"
		variant="secondary"
		size="icon-lg"
		aria-label={label}
		tabindex={-1}
		onpointerdown={keepFocus}
		onpointerup={(event) => {
			if (
				event.isPrimary &&
				event.button === 0 &&
				event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))
			)
				void press();
		}}
		onclick={(event) => {
			if (event.detail === 0) void press();
		}}
	>
		<span class="text-xl">{symbol}</span>
	</Button>
{/snippet}

<div
	popover="manual"
	{@attach dock}
	class="fixed inset-x-0 top-auto bottom-0 z-50 m-0 flex h-fit w-full touch-manipulation items-center gap-2 border-t bg-popover px-3 py-1 text-popover-foreground"
>
	{#if onoperator}
		{@render key('Subtract', '−', () => onoperator('−'))}
		{@render key('Add', '+', () => onoperator('+'))}
		{#if preview !== undefined}
			<span aria-hidden="true" class="ml-auto text-right text-base font-medium tabular-nums">
				= {formatCents(preview)}
			</span>
		{/if}
	{:else if ontoggle}
		{@render key('Toggle sign', '±', ontoggle)}
	{/if}
</div>
