<script lang="ts">
	import { Checkbox } from '$lib/components/ui/checkbox';

	import { bulkPress } from './bulkPress';
	import type { RegisterController } from './register.svelte';

	let { register }: { register: RegisterController } = $props();

	const press = $derived(bulkPress(register));
</script>

<Checkbox
	look="roomy"
	bind:checked={
		() => register.rows.length > 0 && register.selected.length === register.rows.length,
		(checked: boolean) => {
			register.select(
				register.rows.map((row) => row._id),
				checked
			);
		}
	}
	indeterminate={register.selecting && register.selected.length < register.rows.length}
	disabled={register.bulkBlocked || register.rows.length === 0}
	{...press}
	aria-label="Select all {String(register.rows.length)} shown"
/>
