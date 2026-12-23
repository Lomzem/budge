<script lang="ts">
	import { onMount } from 'svelte';
	import type { MediaQuery } from 'svelte/reactivity';

	import type { Id } from '../../../convex/_generated/dataModel';
	import { RegisterController } from '../../../src/lib/features/transactions/register.svelte';
	import type { OpenRegister } from './open-page';

	interface Props {
		accountId: Id<'accounts'>;
		onopen: (register: OpenRegister) => void;
	}
	const { accountId, onopen }: Props = $props();

	function open() {
		const register = new RegisterController(() => accountId, {
			current: false
		} as unknown as MediaQuery);
		onMount(() => register.mount());
		onMount(() => register.attach());
		onopen(register);
	}
	open();
</script>
