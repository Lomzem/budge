<script lang="ts">
	import { useMutation } from 'convex-svelte';
	import { tick } from 'svelte';

	import { api } from '$convex/_generated/api';
	import { getShellQueries } from '$lib/features/shell';
	import { attempt } from '$lib/shared/attempt';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { dayOfMonth, formatDate, localToday, monthOf } from '$lib/shared/domain/date';
	import { mainRegion } from '$lib/shared/focusReturn';
	import { errorLabel } from '$lib/shared/errorLabel';

	import LaterCutoverDialog from './later-cutover-dialog.svelte';

	let { headingLevel = 2 }: { headingLevel?: 2 | 3 } = $props();

	const id = $props.id();
	const { settings } = getShellQueries();
	const setCutoverDate = useMutation(api.cutover.functions.setCutoverDate);

	const cutoverDate = $derived(settings.data?.cutoverDate ?? null);
	let changing = $state(false);
	let date = $state(dayOfMonth(monthOf(localToday()), 1));
	let error = $state('');
	let saving = $state(false);
	let dateInput: HTMLInputElement | null = $state(null);
	let changeButton: HTMLElement | null = $state(null);
	let preview: { open: (from: string, to: string) => void; isOpen: () => boolean } | undefined =
		$state();

	async function startChange() {
		if (cutoverDate !== null) date = cutoverDate;
		error = '';
		changing = true;
		await tick();
		dateInput?.focus();
	}

	async function stopChange() {
		changing = false;
		await tick();
		changeButton?.focus();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (saving) return;
		if (cutoverDate !== null && date > cutoverDate) {
			error = '';
			preview?.open(cutoverDate, date);
			return;
		}
		const input = dateInput;
		saving = true;
		error = '';
		const saved = await attempt(() => setCutoverDate({ cutoverDate: date }));
		saving = false;
		if (dateInput !== input) return;
		if (saved.ok) await stopChange();
		else {
			error = errorLabel(saved.error, 'Save');
			await tick();
			dateInput?.focus();
		}
	}
</script>

<section aria-labelledby="{id}-heading" class="flex flex-col gap-3">
	{#if headingLevel === 3}
		<h3 id="{id}-heading" class="font-bold">Cutover date</h3>
	{:else}
		<h2 id="{id}-heading" class="text-lg font-bold">Cutover date</h2>
	{/if}
	{#if changing || saving || cutoverDate === null}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<form
			class="flex flex-wrap items-center gap-2"
			onsubmit={submit}
			onkeydown={(event) => {
				if (event.key !== 'Escape' || preview?.isOpen() === true) return;
				if (saving) {
					event.preventDefault();
					event.stopPropagation();
					return;
				}
				if (cutoverDate === null) return;
				event.preventDefault();
				error = '';
				void stopChange();
			}}
		>
			<div class="w-44">
				<Input
					id="{id}-date"
					type="date"
					aria-label="Cutover date"
					aria-invalid={error !== ''}
					aria-describedby={error ? id + '-error' : undefined}
					disabled={saving}
					oninput={() => (error = '')}
					bind:ref={dateInput}
					bind:value={date}
					required
				/>
			</div>
			<div class="grid min-w-20">
				<Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
			</div>
			{#if cutoverDate !== null}
				<Button type="button" variant="ghost" disabled={saving} onclick={stopChange}>Cancel</Button>
			{/if}
		</form>
	{:else}
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<time datetime={cutoverDate} class="flex min-h-9 items-center font-bold">
				{formatDate(cutoverDate)}
			</time>
			<Button variant="outline" bind:ref={changeButton} onclick={startChange}>Change</Button>
		</div>
	{/if}
	<p id="{id}-error" role="alert" class={['text-sm text-destructive', error === '' && '-mt-3']}>
		{error}
	</p>
</section>

<LaterCutoverDialog
	bind:this={preview}
	onmoved={() => {
		changing = false;
	}}
	returnFocus={{
		opener: () => dateInput,
		continuation: () => changeButton,
		fallback: mainRegion
	}}
/>
