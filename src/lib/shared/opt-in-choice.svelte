<script lang="ts">
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Label } from '$lib/components/ui/label';

	let {
		checked = $bindable(false),
		label,
		current
	}: {
		checked?: boolean;
		label: string;
		current?: string | undefined;
	} = $props();

	const id = $props.id();
</script>

<div class="flex items-start gap-2 break-words">
	<span class="mt-0.5 flex">
		<Checkbox
			id="{id}-opt-in"
			bind:checked
			aria-describedby={current === undefined ? undefined : `${id}-current`}
		/>
	</span>
	<span class="flex min-w-0 flex-col gap-0.5">
		<Label for="{id}-opt-in">{label}</Label>
		{#if current !== undefined}
			<span id="{id}-current" class="text-xs text-muted-foreground">Current: {current}</span>
		{/if}
	</span>
</div>
