import { setupAuth, setupConvex, type FetchAccessToken } from 'convex-svelte';
import { useClerkContext } from 'svelte-clerk';

import { env } from '$env/dynamic/public';
import { PUBLIC_CONVEX_URL } from '$env/static/public';

import { attempt } from '$lib/shared/attempt';
import { convexUrl } from '$lib/shared/convexUrl';

export function setupConvexWithClerk() {
	setupConvex(convexUrl(PUBLIC_CONVEX_URL, env.PUBLIC_CONVEX_URL));

	const clerk = useClerkContext();
	const sessionId = $derived(clerk.session?.id);

	const fetchAccessTokenStableWithinSession: FetchAccessToken = $derived.by(() => {
		const id = sessionId;
		return async ({ forceRefreshToken }) => {
			const session = clerk.session;
			if (!session || session.id !== id) return null;
			const token = await attempt(() => session.getToken({ skipCache: forceRefreshToken }));
			return token.ok ? token.value : null;
		};
	});

	setupAuth(() => ({
		isLoading: !clerk.isLoaded,
		isAuthenticated: sessionId !== undefined,
		fetchAccessToken: fetchAccessTokenStableWithinSession
	}));
}
