<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import XIcon from '@lucide/svelte/icons/x';
	import { tick } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { on } from 'svelte/events';
	import { MediaQuery } from 'svelte/reactivity';

	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import CategoryList from '$lib/shared/category-list.svelte';
	import { formatDate } from '$lib/shared/domain/date';
	import { formatCents } from '$lib/shared/domain/money';
	import OptInChoice from '$lib/shared/opt-in-choice.svelte';
	import ReloadButton from '$lib/shared/reload-button.svelte';
	import { viewportPadding } from '$lib/shared/viewportPadding';

	import { UNCATEGORIZED_OPTION } from './domain/rowOperations';
	import { swipeOf } from './domain/swipe';
	import type { Triage } from './triage.svelte';

	let { triage, allAccounts }: { triage: Triage; allAccounts: boolean } = $props();

	const phone = new MediaQuery('(max-width: 639px)', false);
	const card = $derived(triage.card);
	const suggestion = $derived(triage.suggestion);
	let list = $state<{ takeFocus: () => void } | null>();
	let focusEntered = false;

	function listMounted(mounted: typeof list) {
		list = mounted;
		if (focusEntered) mounted?.takeFocus();
	}

	const forgetFocusOnClose: Attachment = () => () => {
		focusEntered = false;
	};

	async function act(action: () => void) {
		action();
		await tick();
		list?.takeFocus();
	}

	const swipes: Attachment<HTMLElement> = (header) => {
		let from: { x: number; y: number } | undefined;
		const forget = () => {
			from = undefined;
		};
		const stops = [
			on(header, 'pointerdown', ({ pointerType, isPrimary, target, clientX, clientY }) => {
				const onControl = target instanceof Element && target.closest('button') !== null;
				const starts = pointerType === 'touch' && isPrimary && !onControl;
				from = starts ? { x: clientX, y: clientY } : undefined;
			}),
			on(header, 'pointerup', ({ clientX, clientY }) => {
				const swipe = from && swipeOf(clientX - from.x, clientY - from.y);
				forget();
				if (swipe === 'left') triage.skip();
				else if (swipe === 'right') triage.acceptSuggestion();
			}),
			on(header, 'pointercancel', forget)
		];
		return () => {
			for (const stop of stops) stop();
		};
	};
</script>

{#snippet bar()}
	<div class="touch-pan-y select-none" {@attach swipes}>
		<div class="-ml-3 flex items-center justify-between gap-2">
			<Button
				variant="ghost"
				disabled={!triage.canGoBack}
				onclick={() =>
					act(() => {
						triage.back();
					})}
			>
				<ChevronLeftIcon aria-hidden="true" />
				Back
			</Button>
			<Dialog.Title>Categorize</Dialog.Title>
			<Dialog.Close>
				{#snippet child({ props })}
					<Button variant="ghost" size="icon-lg" aria-label="Close" {...props}>
						<XIcon aria-hidden="true" />
					</Button>
				{/snippet}
			</Dialog.Close>
		</div>
		<div aria-live="polite" class="min-h-13 pr-2 pb-1">
			{#if card}
				<div class="flex items-baseline justify-between gap-3 text-lg font-bold">
					<span data-testid="triage-payee" class="min-w-0 truncate">{card.payee}</span>
					<span class="shrink-0 tabular-nums">{formatCents(card.row.amount)}</span>
				</div>
				<div class="flex gap-3 text-sm whitespace-nowrap text-muted-foreground">
					<time datetime={card.row.date} class="shrink-0">{formatDate(card.row.date)}</time>
					{#if allAccounts}<span class="min-w-0 truncate">{card.row.accountName}</span>{/if}
					<span class="min-w-14 shrink-0">{triage.left}</span>
					{#if card.row.memo}<span class="min-w-0 truncate">{card.row.memo}</span>{/if}
				</div>
			{/if}
		</div>
	</div>
{/snippet}

<Dialog.Root
	open={triage.showing}
	onOpenChange={(next) => {
		if (!next) triage.close();
	}}
>
	<Dialog.Content
		side={phone.current ? 'bottom' : 'top'}
		layout="sheet"
		fixedHeight
		showCloseButton={false}
		returnFocus={triage.returnFocus}
		{bar}
		{@attach viewportPadding}
		{@attach forgetFocusOnClose}
		onOpenAutoFocus={(event: Event) => {
			focusEntered = true;
			if (!list) return;
			event.preventDefault();
			list.takeFocus();
		}}
		onkeydowncapture={(event: KeyboardEvent) => {
			if (event.key !== 'Enter' || !event.repeat) return;
			event.preventDefault();
			event.stopPropagation();
		}}
	>
		{#if card}
			<CategoryList
				bind:this={() => list, listMounted}
				choices={card.choices}
				value={card.option === UNCATEGORIZED_OPTION ? undefined : card.option}
				searchLabel={card.row.startingBalance
					? 'Search Categories'
					: 'Search Categories and Transfers'}
				height="fill"
				start={card.option === UNCATEGORIZED_OPTION
					? (suggestion?.option ?? UNCATEGORIZED_OPTION)
					: card.option}
				subject={card.row._id}
				onpick={(option) =>
					void act(() => {
						triage.pick(option);
					})}
			/>
			<div class="flex shrink-0 flex-col gap-2 border-t px-4 py-3">
				{#if triage.alert !== ''}
					<p role="alert" class="text-sm break-words text-destructive">{triage.alert}</p>
				{/if}
				{#if card.remembering}
					<OptInChoice
						bind:checked={triage.remember}
						label={card.remembering.label}
						current={card.remembering.current}
					/>
				{/if}
				<div class="flex items-center gap-2">
					<span class={['flex', card.row.startingBalance && 'invisible']}>
						<Button
							variant="outline"
							disabled={triage.locked}
							onclick={() => {
								triage.split();
							}}
						>
							Split
						</Button>
					</span>
					<Button
						variant="outline"
						disabled={triage.lookingUp}
						onclick={() =>
							act(() => {
								triage.skip();
							})}
					>
						Skip
					</Button>
					{#if suggestion}
						<span class="ml-auto flex min-w-0">
							<Button
								disabled={triage.locked}
								aria-label="Categorize as {suggestion.label}"
								onclick={() =>
									act(() => {
										triage.acceptSuggestion();
									})}
							>
								<span class="truncate">{suggestion.label}</span>
							</Button>
						</span>
					{/if}
				</div>
			</div>
		{:else if triage.failed}
			<div class="flex items-center justify-between gap-3 p-4">
				<p role="alert" class="text-destructive">Transactions: Unavailable</p>
				<ReloadButton />
			</div>
		{:else}
			<p role="status" class="p-4 text-muted-foreground">Loading…</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>
