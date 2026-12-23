<script lang="ts">
	import { useMutation, useQuery } from 'convex-svelte';

	import { api } from '$convex/_generated/api';
	import type { Id } from '$convex/_generated/dataModel';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Label } from '$lib/components/ui/label';
	import SelectField from '$lib/shared/select-field.svelte';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import type { FocusDestination, FocusReturn } from '$lib/shared/focusReturn';
	import { errorLabel, thrownErrorLabel } from '$lib/shared/errorLabel';
	import ReloadButton from '$lib/shared/reload-button.svelte';

	import MergeHistory from './merge-history.svelte';
	import type { ManagedGroup } from './categoryActions.svelte';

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

	const preview = useQuery(api.categories.functions.mergePreview, () =>
		open && category ? { categoryId: category.id } : 'skip'
	);
	const remove = useMutation(api.categories.functions.remove);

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

	const destination = $derived(
		choices.flatMap((group) => group.categories).find((choice) => choice._id === destinationId)
	);

	export function reset() {
		dialog.open({});
		destinationId = '';
		error = '';
		deleted = false;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!preview.data || dialog.pending('save') || !category || !destination) return;
		const { id } = category;
		const removed = await dialog.run('save', () =>
			remove({ categoryId: id, destinationId: destination._id })
		);
		if (removed.ok) {
			deleted = true;
			open = false;
		} else error = errorLabel(removed.error, 'Merge');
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
		</Dialog.Header>
		{#if preview.error}
			<p role="alert" class="text-destructive">{thrownErrorLabel(preview.error, 'History')}</p>
			<Dialog.Footer>
				<ReloadButton />
			</Dialog.Footer>
		{:else if !preview.data}
			<p role="status">Loading history…</p>
		{:else}
			<form class="flex flex-col gap-4" onsubmit={submit}>
				<MergeHistory
					preview={preview.data}
					source={category?.name ?? 'Category'}
					destination={destination?.name}
				/>
				<div class="flex flex-col gap-2">
					<Label for="delete-category-destination">Destination</Label>
					<SelectField
						id="delete-category-destination"
						required
						wrap
						disabled={dialog.pending('save') || choices.length === 0}
						bind:value={destinationId}
						placeholder={choices.length === 0 ? 'No other Category' : 'Pick a Category'}
						choices={choices.map((group) => ({
							group: group.name,
							choices: group.categories.map((choice) => ({ value: choice._id, label: choice.name }))
						}))}
					/>
				</div>
				<Dialog.Footer {error}>
					<Button
						type="submit"
						variant="destructive"
						disabled={destination === undefined || dialog.pending('save')}
					>
						Merge
					</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
