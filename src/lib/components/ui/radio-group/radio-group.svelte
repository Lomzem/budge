<script lang="ts">
	import { RadioGroup as RadioGroupPrimitive } from 'bits-ui';
	import { cn } from '$lib/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		value = $bindable(''),
		variant = 'default',
		...restProps
	}: RadioGroupPrimitive.RootProps & { variant?: 'default' | 'segmented' } = $props();
</script>

<RadioGroupPrimitive.Root
	bind:ref
	bind:value
	data-slot="radio-group"
	class={cn(
		'grid w-full',
		variant === 'segmented'
			? 'grid-cols-2 gap-1 rounded-lg bg-muted p-1'
			: 'gap-2 data-[orientation=horizontal]:flex data-[orientation=horizontal]:gap-6',
		className
	)}
	{...restProps}
/>
