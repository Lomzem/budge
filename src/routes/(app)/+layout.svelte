<script lang="ts">
	import { useAuth } from 'convex-svelte';

	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { setupConvexWithClerk } from '$lib/features/auth';
	import { signInQuery } from '$lib/features/auth/domain/signIn';
	import { AuthenticatedShell, ShellFrame, ShellNotice } from '$lib/features/shell';
	import { buttonVariants } from '$lib/components/ui/button';

	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	setupConvexWithClerk();
	const auth = useAuth();
</script>

{#if auth.isAuthenticated}
	<AuthenticatedShell {children} />
{:else if auth.isLoading}
	<ShellFrame />
{:else}
	<ShellNotice>
		<p role="alert">Your session ended.</p>
		<a
			href={resolve('/sign-in') + signInQuery(page.url)}
			data-sveltekit-reload
			class={buttonVariants()}
		>
			Sign in
		</a>
	</ShellNotice>
{/if}
