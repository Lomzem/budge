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
	import Facts from '$lib/shared/facts.svelte';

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
	const destination = $derived(choices.find((g) => g._id === destinationId));

	export function reset() {
		dialog.open({});
		destinationId = '';
		error = '';
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!group) return;
		if (count > 0 && !destination) return;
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
		</Dialog.Header>
		<form class="flex flex-col gap-4" onsubmit={submit}>
			{#if count > 0}
				<Facts
					facts={[
						{ label: 'Categories', value: String(count) },
						{ label: 'Move', value: `${group?.name ?? ''} → ${destination?.name ?? '…'}` }
					]}
				/>
				<div class="flex flex-col gap-2">
					<Label for="delete-group-destination">Destination</Label>
					<SelectField
						id="delete-group-destination"
						required
						disabled={choices.length === 0}
						bind:value={destinationId}
						placeholder={choices.length === 0 ? 'No other Category Group' : 'Pick a group'}
						choices={choices.map((choice) => ({ value: choice._id, label: choice.name }))}
					/>
				</div>
			{/if}
			<Dialog.Footer {error}>
				<Button
					type="submit"
					variant="destructive"
					disabled={(count > 0 && destination === undefined) || dialog.pending('save')}
				>
					Delete permanently
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
