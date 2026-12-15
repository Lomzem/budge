<script lang="ts">
	import { useMutation, useQuery } from 'convex-svelte';

	import { api } from '$convex/_generated/api';
	import type { Id } from '$convex/_generated/dataModel';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Label } from '$lib/components/ui/label';
	import SelectField from '$lib/components/select-field.svelte';
	import { DialogSession } from '$lib/dialogSession.svelte';
	import type { FocusDestination, FocusReturn } from '$lib/focusReturn';

	import type { ManagedGroup } from './types';

	let {
		open = $bindable(false),
		category,
		groups,
		focusAfterDelete
	}: {
		open?: boolean;
		category: { id: Id<'categories'>; name: string } | undefined;

		groups: readonly ManagedGroup[];

		focusAfterDelete: FocusDestination;
	} = $props();

	const preview = useQuery(api.categories.mergePreview, () =>
		open && category ? { categoryId: category.id } : 'skip'
	);
	const remove = useMutation(api.categories.remove);

	const dialog = new DialogSession();
	let destinationId = $state('');
	let error = $state('');
	let deleted = false;

	const choices = $derived(
		groups
			.map((group) => ({
				...group,
				categories: group.categories.filter((c) => c._id !== category?.id)
			}))
			.filter((group) => group.categories.length > 0)
	);

	export function reset() {
		dialog.open({});
		destinationId = '';
		error = '';
		deleted = false;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!preview.data || dialog.pending('save')) return;
		const destination = choices
			.flatMap((group) => group.categories)
			.find((c) => c._id === destinationId);
		if (!category || !destination) {
			error = 'Pick a Category to move its history to.';
			return;
		}
		const { id } = category;
		const removed = await dialog.run('save', () =>
			remove({ categoryId: id, destinationId: destination._id })
		);
		if (removed.ok) {
			deleted = true;
			open = false;
		} else error = removed.error?.message ?? "Budge couldn't merge the Category. Try again.";
	}

	const afterDelete: FocusReturn = {
		opener: (opened) => (deleted ? null : opened),
		get fallback() {
			return focusAfterDelete;
		}
	};
</script>

<Dialog.Root
	bind:open={
		() => open,
		(next) => {
			if (!dialog.pending('save')) open = next;
		}
	}
>
	<Dialog.Content returnFocus={afterDelete} showCloseButton={!dialog.pending('save')}>
		<Dialog.Header>
			<Dialog.Title>Merge {category?.name ?? 'Category'}</Dialog.Title>
			<p class="break-words text-destructive">
				Permanently deletes {category?.name}{preview.data?.removesTarget ? ' and its Target' : ''}.
			</p>
		</Dialog.Header>
		{#if preview.error}
			<p role="alert" class="text-destructive">Couldn't load history. Reopen Merge to retry.</p>
		{:else if !preview.data}
			<p role="status">Loading history…</p>
		{:else if choices.length === 0}
			<p role="alert">Add another Category first.</p>
		{:else}
			<form class="flex flex-col gap-4" onsubmit={submit}>
				<dl class="grid grid-cols-3 gap-x-3 gap-y-1 tabular-nums">
					<dt class="col-span-2">Transactions</dt>
					<dd class="text-right">{preview.data.transactions}</dd>
					<dt class="col-span-2">Split lines</dt>
					<dd class="text-right">{preview.data.splitLines}</dd>
					<dt class="col-span-2">Months with assignments</dt>
					<dd class="text-right">{preview.data.assignedMonths}</dd>
				</dl>
				<div class="flex flex-col gap-2">
					<Label for="delete-category-destination">Merge history into</Label>
					<SelectField
						id="delete-category-destination"
						required
						wrap
						disabled={dialog.pending('save')}
						bind:value={destinationId}
						placeholder="Pick a Category"
						choices={choices.map((group) => ({
							group: group.name,
							choices: group.categories.map((choice) => ({ value: choice._id, label: choice.name }))
						}))}
					/>
				</div>
				<Dialog.Footer {error}>
					<Button type="submit" variant="destructive" disabled={dialog.pending('save')}>
						Merge Categories
					</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
