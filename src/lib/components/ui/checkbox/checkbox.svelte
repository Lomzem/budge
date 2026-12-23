<script lang="ts" module>
	import { type VariantProps, tv } from 'tailwind-variants';

	export const checkboxVariants = tv({
		base: 'peer relative flex shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50',
		variants: {
			look: {
				box: 'size-5 rounded-sm border border-input transition-colors group-has-disabled/field:opacity-50 group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-checked:border-input after:absolute after:-inset-3 focus-visible:border-ring focus-visible:outline-offset-2 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 pointer-coarse:size-6 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground group-has-[:focus-visible]/field-label:data-checked:border-primary dark:data-checked:bg-primary',
				roomy: 'size-9 rounded-md -outline-offset-2 hover:bg-accent pointer-coarse:size-11',
				quiet: 'size-9 rounded-md -outline-offset-2 hover:bg-accent pointer-coarse:size-11'
			}
		},
		defaultVariants: { look: 'box' }
	});

	export type CheckboxLook = NonNullable<VariantProps<typeof checkboxVariants>['look']>;

	const marks: Record<CheckboxLook, { readonly on: string; readonly off: string }> = {
		box: { on: 'text-current', off: 'text-current' },
		roomy: {
			on: 'size-5 rounded-sm border border-primary bg-primary text-primary-foreground pointer-coarse:size-6',
			off: 'size-5 rounded-sm border border-input dark:bg-input/30 pointer-coarse:size-6'
		},
		quiet: {
			on: 'size-5 text-muted-foreground',
			off: 'size-4 rounded-sm border border-input'
		}
	};
</script>

<script lang="ts">
	import { Checkbox as CheckboxPrimitive } from 'bits-ui';
	import CheckIcon from '@lucide/svelte/icons/check';
	import MinusIcon from '@lucide/svelte/icons/minus';
	import { cn, type WithoutChildrenOrChild } from '$lib/utils.js';

	let {
		ref = $bindable(null),
		checked = $bindable(false),
		indeterminate = $bindable(false),
		look = 'box',
		class: className,
		...restProps
	}: WithoutChildrenOrChild<CheckboxPrimitive.RootProps> & { look?: CheckboxLook } = $props();
</script>

<CheckboxPrimitive.Root
	bind:ref
	data-slot="checkbox"
	class={cn(checkboxVariants({ look }), className)}
	bind:checked
	bind:indeterminate
	{...restProps}
>
	{#snippet children({ checked, indeterminate })}
		<div
			data-slot="checkbox-indicator"
			class={[
				'grid place-content-center transition-none [&>svg]:size-3.5',
				checked || indeterminate ? marks[look].on : marks[look].off
			]}
		>
			{#if checked}
				<CheckIcon />
			{:else if indeterminate}
				<MinusIcon />
			{/if}
		</div>
	{/snippet}
</CheckboxPrimitive.Root>
