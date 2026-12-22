<script lang="ts">
	import LogOutIcon from '@lucide/svelte/icons/log-out';
	import { useClerkContext } from 'svelte-clerk';

	import { attempt } from '$lib/shared/attempt';
	import { Button } from '$lib/components/ui/button';

	const context = useClerkContext();
	let state = $state<'idle' | 'pending' | 'failed'>('idle');

	async function signOut() {
		const clerk = context.clerk;
		if (!clerk || state === 'pending') return;
		state = 'pending';
		const result = await attempt(() => clerk.signOut());
		state = result.ok ? 'idle' : 'failed';
	}
</script>

<Button variant="outline" disabled={!context.clerk || state === 'pending'} onclick={signOut}>
	<LogOutIcon aria-hidden="true" />
	{state === 'pending' ? 'Signing out…' : 'Sign out'}
</Button>
{#if state === 'failed'}
	<p role="alert" class="text-destructive">Budge couldn't sign out. Try again.</p>
{/if}
