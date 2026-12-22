<script lang="ts">
	import { Command as CommandPrimitive, useId } from 'bits-ui';
	import { cn } from '$lib/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		label,
		value,
		...restProps
	}: CommandPrimitive.GroupProps & {
		label?: string;
	} = $props();
</script>

<CommandPrimitive.Group
	bind:ref
	data-slot="command-group"
	class={cn('text-foreground', className)}
	value={value ?? label ?? `----${useId()}`}
	{...restProps}
>
	<CommandPrimitive.GroupItems aria-label={label}>
		{@render children?.()}
	</CommandPrimitive.GroupItems>
</CommandPrimitive.Group>
