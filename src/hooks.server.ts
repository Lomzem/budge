import type { Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { withClerkHandler } from 'svelte-clerk/server';

import { bodyFont, shellFontFaces } from '$lib/shared/shellFontFaces';
import { renderTheme, THEME_COOKIE, themeChoice } from '$lib/features/theme/domain/themeScript';

const noStore: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	response.headers.set('cache-control', 'private, no-store');
	return response;
};

export const handle = sequence(noStore, withClerkHandler(), ({ event, resolve }) =>
	resolve(event, {
		preload: ({ type }) => type === 'js' || type === 'css',
		transformPageChunk: ({ html }) =>
			renderTheme(html, themeChoice(event.cookies.get(THEME_COOKIE)))
				.replace('%budge.bodyFont%', bodyFont)
				.replace('%budge.fontFaces%', shellFontFaces)
	})
);
