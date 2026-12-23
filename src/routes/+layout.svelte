<script lang="ts">
	import { onMount } from 'svelte';
	import { ClerkProvider } from 'svelte-clerk';

	import '../app.css';
	import MenuDismissLayer from '$lib/shared/menu-dismiss-layer.svelte';
	import { Theme, setTheme } from '$lib/features/theme';

	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	const theme = new Theme();
	setTheme(theme);
	onMount(() => theme.mount());
</script>

<ClerkProvider
	{...data}
	signInUrl="/sign-in"
	signInFallbackRedirectUrl="/"
	afterSignOutUrl="/sign-in"
>
	{@render children()}
	<MenuDismissLayer />
</ClerkProvider>
