<script lang="ts">
	import { cn, type WithElementRef } from '$lib/utils.js';
	import type { HTMLInputAttributes, HTMLInputTypeAttribute } from 'svelte/elements';

	type InputType = Exclude<HTMLInputTypeAttribute, 'file'>;

	type Props = WithElementRef<
		Omit<HTMLInputAttributes, 'type' | 'value'> & { value?: string | number | null } & (
				| { type: 'file'; files?: FileList }
				| { type?: InputType; files?: undefined }
			)
	>;

	let {
		ref = $bindable(null),
		value = $bindable(),
		type,
		files = $bindable(),
		class: className,
		'data-slot': dataSlot = 'input',
		variant = 'default',
		...restProps
	}: Props & { variant?: 'default' | 'cell' | 'hero' } = $props();
</script>

{#if type === 'file'}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={cn(
			'h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 py-1 text-base transition-colors file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-busy:border-dashed aria-busy:border-muted-foreground/60 aria-busy:text-muted-foreground aria-invalid:border-destructive aria-invalid:outline-destructive aria-invalid:focus-visible:border-destructive aria-invalid:focus-visible:outline-destructive pointer-coarse:h-11',
			className
		)}
		type="file"
		bind:files
		bind:value
		{...restProps}
	/>
{:else}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={cn(
			'h-9 w-full min-w-0 rounded-md border border-input bg-card px-3 py-1 text-base transition-colors file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60 aria-busy:border-dashed aria-busy:border-muted-foreground/60 aria-busy:text-muted-foreground aria-invalid:border-destructive aria-invalid:outline-destructive aria-invalid:focus-visible:border-destructive aria-invalid:focus-visible:outline-destructive pointer-coarse:h-11',
			variant === 'cell' && 'h-8 border-transparent bg-transparent hover:border-input',
			variant === 'hero' && 'h-13 text-2xl font-semibold tabular-nums pointer-coarse:h-13',
			className
		)}
		{type}
		bind:value
		{...restProps}
	/>
{/if}
