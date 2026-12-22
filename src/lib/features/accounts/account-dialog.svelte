<script lang="ts">
	import { useMutation } from 'convex-svelte';

	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { api } from '$convex/_generated/api';
	import { CutoverDate } from '$lib/features/cutover';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import SignedInput from '$lib/shared/signed-input.svelte';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import * as RadioGroup from '$lib/components/ui/radio-group';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import { formatDate } from '$lib/shared/domain/date';
	import { parseCents } from '$lib/shared/domain/money';
	import { mainRegion } from '$lib/shared/focusReturn';
	import { errorLabel } from '$lib/shared/errorLabel';
	import { getShellQueries } from '$lib/features/shell';

	const { settings } = getShellQueries();
	const createAccount = useMutation(api.accounts.functions.create);

	let shown = $state(false);
	let name = $state('');
	let kind: 'cash' | 'creditCard' = $state('cash');
	let balance = $state('');
	let error = $state('');
	let nameInput = $state<HTMLInputElement | null>(null);
	let focusEntered = false;
	const dialog = new DialogSession();

	const cutoverDate = $derived(settings.data?.cutoverDate);

	export function open() {
		dialog.open({});
		name = '';
		kind = 'cash';
		balance = '';
		error = '';
		focusEntered = false;
		shown = true;
	}

	function focusOnceTheCutoverIsSet(input: HTMLInputElement) {
		if (focusEntered) input.focus();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		const cents = balance.trim() === '' ? 0 : parseCents(balance);
		if (cents === undefined) {
			error = 'Enter the balance as an amount, such as 1,250.00.';
			return;
		}
		const startingBalance = kind === 'creditCard' ? -cents : cents;
		const added = await dialog.run('save', () => createAccount({ name, kind, startingBalance }));
		if (!added.ok) {
			error = errorLabel(added.error, 'Add');
			return;
		}
		shown = false;
		await goto(resolve('/(app)/transactions/[accountId]', { accountId: added.value }));
	}
</script>

<Dialog.Root bind:open={shown}>
	<Dialog.Content
		returnFocus={{ fallback: mainRegion }}
		onOpenAutoFocus={(event: Event) => {
			focusEntered = true;
			if (nameInput === null) return;
			event.preventDefault();
			nameInput.focus();
		}}
	>
		<Dialog.Header>
			<Dialog.Title>Add Account</Dialog.Title>
		</Dialog.Header>
		{#if cutoverDate === null}
			<CutoverDate headingLevel={3} />
		{:else if cutoverDate !== undefined}
			<form class="flex flex-col gap-4" onsubmit={submit}>
				<div class="flex flex-col gap-2">
					<Label for="account-name">Name</Label>
					<Input
						id="account-name"
						bind:ref={nameInput}
						bind:value={name}
						{@attach focusOnceTheCutoverIsSet}
						required
						autocomplete="off"
					/>
				</div>
				<fieldset class="flex flex-col gap-2">
					<legend class="mb-2 text-sm font-medium">Type</legend>
					<RadioGroup.Root bind:value={kind}>
						<div class="flex items-center gap-2">
							<RadioGroup.Item value="cash" id="account-kind-cash" />
							<Label for="account-kind-cash">Cash, such as checking or savings</Label>
						</div>
						<div class="flex items-center gap-2">
							<RadioGroup.Item value="creditCard" id="account-kind-credit" />
							<Label for="account-kind-credit">Credit card</Label>
						</div>
					</RadioGroup.Root>
				</fieldset>
				<div class="flex flex-col gap-2">
					<Label for="account-balance">
						{kind === 'creditCard' ? 'Amount owed' : 'Starting balance'} on {formatDate(
							cutoverDate
						)}
					</Label>
					<SignedInput
						id="account-balance"
						bind:value={balance}
						placeholder="0.00"
						autocomplete="off"
					/>
				</div>
				<Dialog.Footer {error}>
					<Button type="submit" disabled={dialog.pending('save')}>Add Account</Button>
				</Dialog.Footer>
			</form>
		{:else}
			<p role="status" class="text-muted-foreground">Loading…</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>
