<script lang="ts">
	import { useMutation } from 'convex-svelte';

	import { api } from '$convex/_generated/api';
	import type { Id } from '$convex/_generated/dataModel';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import { mainRegion } from '$lib/shared/focusReturn';
	import { errorLabel } from '$lib/shared/errorLabel';

	let { accountId, currentName }: { accountId: Id<'accounts'>; currentName: string } = $props();

	const rename = useMutation(api.accounts.functions.rename);
	let shown = $state(false);
	let name = $state('');
	let error = $state('');
	const dialog = new DialogSession();

	export function open() {
		dialog.open({});
		name = currentName;
		error = '';
		shown = true;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		const renamed = await dialog.run('save', () => rename({ accountId, name }));
		if (renamed.ok) shown = false;
		else error = errorLabel(renamed.error, 'Rename');
	}
</script>

<Dialog.Root bind:open={shown}>
	<Dialog.Content returnFocus={{ fallback: mainRegion }}>
		<Dialog.Header>
			<Dialog.Title>Rename Account</Dialog.Title>
		</Dialog.Header>
		<form class="flex flex-col gap-4" onsubmit={submit}>
			<div class="flex flex-col gap-2">
				<Label for="rename-account-name">Name</Label>
				<Input id="rename-account-name" bind:value={name} required autocomplete="off" />
			</div>
			<Dialog.Footer {error}>
				<Button type="submit" disabled={dialog.pending('save')}>Save</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
