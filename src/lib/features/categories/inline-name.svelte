<script lang="ts">
	import { tick, type Snippet } from 'svelte';

	import { attempt } from '$lib/shared/attempt';
	import { keepRefusalInView } from '$lib/shared/refusalInView';
	import { errorLabel } from '$lib/shared/errorLabel';

	import InlineNameField from './inline-name-field.svelte';

	let {
		name,
		label,
		editing = $bindable(false),
		class: className = '',
		onsave,
		onleave,
		children
	}: {
		name: string;

		label: string;
		editing?: boolean;
		class?: string;
		onsave: (name: string) => Promise<unknown>;

		onleave: () => void;
		children: Snippet<[string]>;
	} = $props();

	let pending: string | null = $state(null);
	let failed: { name: string; error: string } | null = $state(null);
	let latest = 0;
	let field: { refuse: (message: string) => void } | undefined = $state();

	async function save(next: string) {
		pending = next;
		const ticket = ++latest;
		const saved = await attempt(() => onsave(next));
		if (ticket !== latest) return;
		pending = null;
		if (saved.ok) return;
		const message = errorLabel(saved.error, 'Rename');
		if (editing && field) {
			field.refuse(message);
			return;
		}
		failed = { name: next, error: message };
		editing = true;
	}

	function commit(next: string) {
		editing = false;
		if (next !== (pending ?? name)) void save(next);
	}

	async function leave() {
		editing = false;
		await tick();
		onleave();
	}
</script>

{#if editing}
	<InlineNameField
		bind:this={field}
		name={pending ?? failed?.name ?? name}
		refusal={failed?.error ?? ''}
		{label}
		class={className}
		onopened={() => (failed = null)}
		oncommit={commit}
		onleave={() => void leave()}
	/>
{:else if failed}
	<div class={['flex min-w-0 flex-1 flex-col', className]}>
		{@render children(name)}
		<p role="alert" class="mt-1 text-sm text-destructive" {@attach keepRefusalInView}>
			{failed.error}
		</p>
	</div>
{:else}
	{@render children(pending ?? name)}
{/if}
