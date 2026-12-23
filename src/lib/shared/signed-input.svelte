<script lang="ts">
	import { tick, type ComponentProps } from 'svelte';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { toggleSign } from './domain/money';

	let {
		value = $bindable(''),
		ref = $bindable(null),
		toggleLabel = 'Toggle sign',
		...props
	}: Omit<ComponentProps<typeof Input>, 'ref' | 'value' | 'type' | 'files' | 'inputmode'> & {
		value: string;
		ref?: HTMLInputElement | null;
		toggleLabel?: string;
	} = $props();

	async function toggle() {
		value = toggleSign(value);
		ref?.focus({ preventScroll: true });
		await tick();
		ref?.setSelectionRange(value.length, value.length);
	}
</script>

<div class="relative">
	<div class="pointer-coarse:*:pl-11">
		<Input {...props} bind:ref bind:value inputmode="decimal" />
	</div>
	<div class="absolute inset-y-0 left-0 hidden touch-manipulation items-center pointer-coarse:flex">
		<Button
			variant="ghost"
			size="icon-lg"
			tabindex={-1}
			aria-label={toggleLabel}
			aria-pressed={/^[-−]/.test(value)}
			onmousedown={(event) => {
				event.preventDefault();
			}}
			onclick={toggle}
		>
			<span class="text-xl">±</span>
		</Button>
	</div>
</div>
