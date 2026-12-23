<script lang="ts">
	import { useMutation } from 'convex-svelte';
	import { tick } from 'svelte';

	import { api } from '$convex/_generated/api';
	import type { Id } from '$convex/_generated/dataModel';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { DialogSession } from '$lib/shared/dialogSession.svelte';
	import { errorLabel } from '$lib/shared/errorLabel';

	interface Payee {
		readonly _id: Id<'payees'>;
		readonly name: string;
	}

	let {
		value = $bindable(''),
		choices,
		saved,
		disabled,
		saving,
		onrename
	}: {
		value: string;
		choices: readonly Payee[];
		saved: Payee | undefined;
		disabled: boolean;
		saving: boolean;
		onrename: (payeeId: Id<'payees'>, name: string) => void;
	} = $props();

	const name = $derived(value.trim());
	const selected = $derived(
		saved?.name === name ? saved : choices.find((choice) => choice.name === name)
	);
	const matches = $derived.by(() => {
		const query = name.toLowerCase();
		return choices.filter((choice) => choice.name.toLowerCase().includes(query));
	});
	let suggesting = $state(false);
	let index = $state(-1);
	const expanded = $derived.by(() => suggesting && matches.length > 0);
	const active = $derived(expanded ? matches[index] : undefined);

	function accept(payee?: Payee) {
		if (payee) value = payee.name;
		suggesting = false;
		document.getElementById('transaction-amount')?.focus();
	}

	async function keydown(event: KeyboardEvent) {
		if (event.isComposing || event.metaKey || event.ctrlKey) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			accept(active);
		} else if (event.key === 'Escape' && expanded) {
			event.preventDefault();
			event.stopPropagation();
			suggesting = false;
		} else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && matches.length) {
			event.preventDefault();
			const down = event.key === 'ArrowDown';
			if (active) index = (index + (down ? 1 : -1) + matches.length) % matches.length;
			else index = down ? 0 : matches.length - 1;
			suggesting = true;
			await tick();
			if (active)
				document.getElementById(`payee-${active._id}`)?.scrollIntoView({ block: 'nearest' });
		}
	}

	const rename = useMutation(api.payees.functions.rename);
	const dialog = new DialogSession<Payee>();
	let proposed = $state('');
	let error = $state('');

	function startRename() {
		if (!selected) return;
		proposed = selected.name;
		error = '';
		dialog.open(selected);
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!dialog.current || dialog.pending('save')) return;
		const payeeId = dialog.current._id;
		const nextName = proposed.trim();
		const result = await dialog.run('save', () => rename({ payeeId, name: nextName }));
		if (!result.ok) {
			error = errorLabel(result.error, 'Rename');
			return;
		}
		onrename(payeeId, nextName);
		dialog.dismiss();
	}
</script>

<div class="flex flex-col gap-2">
	<div class="flex items-center justify-between gap-2">
		<Label for="transaction-payee">Payee</Label>
		{#if !disabled && selected}
			<Button type="button" variant="ghost" size="sm" disabled={saving} onclick={startRename}>
				Rename Payee
			</Button>
		{/if}
	</div>
	<div class="relative min-w-0">
		<Input
			id="transaction-payee"
			bind:value
			role="combobox"
			aria-autocomplete="list"
			aria-expanded={expanded}
			aria-controls={expanded ? 'transaction-payees' : undefined}
			aria-activedescendant={active ? `payee-${active._id}` : undefined}
			autocomplete="off"
			{disabled}
			oninput={(event: Event & { currentTarget: HTMLInputElement }) => {
				const typed = event.currentTarget.value.trim();
				index = -1;
				suggesting = typed !== '' && !choices.some((choice) => choice.name === typed);
			}}
			onblur={() => (suggesting = false)}
			onkeydown={keydown}
		/>
		{#if expanded}
			<div
				id="transaction-payees"
				role="listbox"
				aria-label="Suggestions"
				class="absolute inset-x-0 top-full z-10 mt-1 flex max-h-44 flex-col rounded-lg bg-popover p-1 shadow-lg ring-1 ring-border"
			>
				<ScrollArea>
					{#each matches as choice (choice._id)}
						<button
							id={`payee-${choice._id}`}
							type="button"
							role="option"
							aria-selected={choice === active}
							tabindex="-1"
							class="block min-h-9 w-full rounded-md px-2 text-left break-words hover:bg-muted aria-selected:bg-muted pointer-coarse:min-h-11"
							onpointerdown={(event) => {
								event.preventDefault();
							}}
							onclick={() => {
								accept(choice);
							}}
						>
							{choice.name}
						</button>
					{/each}
				</ScrollArea>
			</div>
		{/if}
	</div>
</div>

<Dialog.Root
	open={dialog.current !== null}
	onOpenChange={(open) => {
		if (!open && !dialog.pending('save')) dialog.dismiss();
	}}
>
	<Dialog.Content returnFocus={{ fallback: () => document.getElementById('transaction-payee') }}>
		<Dialog.Header>
			<Dialog.Title>Rename Payee</Dialog.Title>
		</Dialog.Header>
		<form class="flex flex-col gap-4" onsubmit={submit}>
			<div class="flex flex-col gap-2">
				<Label for="rename-payee">New name for {dialog.current?.name} on all Transactions</Label>
				<Input
					id="rename-payee"
					bind:value={proposed}
					autocomplete="off"
					required
					disabled={dialog.pending('save')}
				/>
			</div>
			<Dialog.Footer {error}>
				<Button
					type="submit"
					disabled={dialog.pending('save') ||
						proposed.trim() === '' ||
						proposed.trim() === dialog.current?.name}
				>
					Rename Payee
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
