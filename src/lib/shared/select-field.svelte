<script lang="ts">
	import * as Select from '$lib/components/ui/select';

	import { separated, type Choice, type Choices } from './choices';

	let {
		value = $bindable(''),
		choices,
		placeholder = '',
		disabled = false,
		required = false,
		wrap = false,
		onValueChange,
		onclosed,
		...trigger
	}: {
		id: string;
		'aria-invalid'?: boolean | undefined;
		'aria-describedby'?: string | undefined;
		value?: string;
		choices: Choices;
		placeholder?: string;
		disabled?: boolean;
		required?: boolean;
		wrap?: boolean;
		onValueChange?: (value: string) => void;
		onclosed?: () => void;
	} = $props();

	const flat = $derived(choices.flatMap((entry) => ('group' in entry ? entry.choices : [entry])));
	const chosen = $derived(flat.find((choice) => choice.value === value));

	const key = (choice: string) => `choice:${choice}`;
	const unkey = (picked: string) => picked.slice('choice:'.length);
</script>

{#snippet item(choice: Choice, group?: string)}
	<Select.Item value={key(choice.value)} label={choice.label} disabled={choice.disabled ?? false}>
		<span class="flex items-baseline justify-between gap-3">
			<span class="min-w-0 break-words">{choice.label}</span>
			{#if group !== undefined}
				<span aria-hidden="true" class="max-w-2/5 shrink-0 truncate text-xs text-muted-foreground">
					{group}
				</span>
			{/if}
		</span>
	</Select.Item>
{/snippet}

<Select.Root
	type="single"
	bind:value={
		() => (chosen ? key(chosen.value) : ''),
		(picked: string) => {
			if (picked === '') return;
			value = unkey(picked);
			onValueChange?.(value);
		}
	}
	{disabled}
	onOpenChangeComplete={(next: boolean) => {
		if (!next) onclosed?.();
	}}
	items={flat.map((choice) => ({
		value: key(choice.value),
		label: choice.label,
		disabled: choice.disabled ?? false
	}))}
>
	<Select.Trigger {...trigger} aria-required={required} {wrap}>
		<span class={wrap ? 'min-w-0 break-words whitespace-normal' : 'min-w-0 truncate'}>
			{chosen?.label ?? placeholder}
		</span>
	</Select.Trigger>
	<Select.Content>
		{#each choices as entry, index (index)}
			{#if separated(choices, index)}
				<Select.Separator decorative />
			{/if}
			{#if 'group' in entry}
				<Select.Group aria-label={entry.group}>
					{#each entry.choices as choice (choice.value)}
						{@render item(choice, entry.group)}
					{/each}
				</Select.Group>
			{:else}
				{@render item(entry)}
			{/if}
		{/each}
	</Select.Content>
</Select.Root>
