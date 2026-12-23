<script lang="ts">
	import { RadioGroup as RadioGroupPrimitive } from 'bits-ui';
	import type { Snippet } from 'svelte';

	let {
		children,
		...restProps
	}: Pick<RadioGroupPrimitive.ItemProps, 'id' | 'value' | 'disabled'> & {
		children: Snippet;
	} = $props();
</script>

<RadioGroupPrimitive.Item
	data-slot="radio-group-segment"
	class="min-h-11 rounded-md py-2 text-center text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 data-checked:bg-card data-checked:font-medium data-checked:text-foreground data-checked:shadow-sm data-checked:ring-1 data-checked:ring-input"
	{...restProps}
>
	{@render children()}
</RadioGroupPrimitive.Item>
