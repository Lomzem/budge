<script lang="ts">
	import { tick, type ComponentProps } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import NumericAccessoryBar from '$lib/components/numeric-accessory-bar.svelte';
	import { Input } from '$lib/components/ui/input';
	import { toggleSign } from '$lib/domain/money';

	let {
		value = $bindable(''),
		ref = $bindable(null),
		onfocus,
		onblur,
		...props
	}: Omit<ComponentProps<typeof Input>, 'ref' | 'value' | 'type' | 'files' | 'inputmode'> & {
		value: string;
		ref?: HTMLInputElement | null;
	} = $props();

	let focused = $state(false);
	const touch = new MediaQuery('(pointer: coarse)', false);

	async function toggle() {
		value = toggleSign(value);
		await tick();
		ref?.setSelectionRange(value.length, value.length);
	}
</script>

<Input
	{...props}
	bind:ref
	bind:value
	inputmode="decimal"
	onfocus={(event) => {
		focused = true;
		onfocus?.(event);
	}}
	onblur={(event) => {
		focused = false;
		onblur?.(event);
	}}
/>
{#if focused && touch.current && ref}
	<NumericAccessoryBar field={ref} ontoggle={toggle} />
{/if}
