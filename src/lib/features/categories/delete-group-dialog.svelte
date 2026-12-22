<script lang="ts">
	import { useMutation } from 'convex-svelte';

	import { api } from '$convex/_generated/api';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Label } from '$lib/components/ui/label';
	import SelectField from '$lib/shared/select-field.svelte';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import { mainRegion } from '$lib/shared/focusReturn';
	import { errorLabel } from '$lib/shared/errorLabel';

	import type { ManagedGroup } from './categoryActions.svelte';

	let {
		open = $bindable(false),
		group,
		groups
	}: {
		open?: boolean;
		group: ManagedGroup | undefined;

		groups: readonly ManagedGroup[];
	} = $props();

	const removeGroup = useMutation(api.categories.functions.removeGroup);

	const dialog = new DialogSession();
	let destinationId = $state('');
	let error = $state('');

	const choices = $derived(groups.filter((g) => g._id !== group?._id));
	const count = $derived(group?.categories.length ?? 0);
	const itsCategories = $derived(count === 1 ? 'its Category' : 'its Categories');

	export function reset() {
		dialog.open({});
		destinationId = '';
		error = '';
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!group) return;
		const destination = choices.find((g) => g._id === destinationId);
		if (count > 0 && !destination) {
			error = `Pick a group to move ${itsCategories} to.`;
			return;
		}
		const id = group._id;
		const removed = await dialog.run('save', () =>
			removeGroup({
				groupId: id,
				...(destination ? { destinationGroupId: destination._id } : {})
			})
		);
		if (removed.ok) open = false;
		else error = errorLabel(removed.error, 'Delete');
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content returnFocus={{ fallback: mainRegion }}>
		<Dialog.Header>
			<Dialog.Title>Delete {group?.name ?? 'Category Group'}</Dialog.Title>
			{#if count > 0}
				<Dialog.Description>
					{#if choices.length === 0}
						{count === 1
							? 'Add another Category Group to take over this Category and its history.'
							: 'Add another Category Group to take over these Categories and their history.'}
					{:else}
						{count === 1
							? 'Its Category moves to the group you pick, with its history.'
							: `Its ${String(count)} Categories move to the group you pick, with their history.`}
					{/if}
				</Dialog.Description>{/if}
		</Dialog.Header>
		{#if count === 0 || choices.length > 0}
			<form class="flex flex-col gap-4" onsubmit={submit}>
				{#if count > 0}
					<div class="flex flex-col gap-2">
						<Label for="delete-group-destination">Move {itsCategories} to</Label>
						<SelectField
							id="delete-group-destination"
							required
							bind:value={destinationId}
							placeholder="Pick a group"
							choices={choices.map((choice) => ({ value: choice._id, label: choice.name }))}
						/>
					</div>
				{/if}
				<Dialog.Footer {error}>
					<Button type="submit" variant="destructive" disabled={dialog.pending('save')}>
						Delete group
					</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
