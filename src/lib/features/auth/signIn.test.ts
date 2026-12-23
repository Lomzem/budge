import { isRedirect } from '@sveltejs/kit';
import { describe, expect, test } from 'vitest';

import { load as app } from '../../../routes/(app)/+layout.server';
import { load as signIn } from '../../../routes/sign-in/+page.server';

function request(path: string, signedIn = false) {
	return {
		url: new URL(path, 'https://budge.test'),
		locals: { auth: () => ({ userId: signedIn ? 'user_test' : null }) }
	} as Parameters<typeof signIn>[0] & Parameters<typeof app>[0];
}

describe('sign-in redirects', () => {
	test.each([
		'/?month=2026-10',
		'/settings',
		'/bank',
		'/transactions/abc123?status=bank-changes&q=Caf%C3%A9+%26+tea%2Fcoffee'
	])('keeps %s through sign-in and an existing session', async (path) => {
		const redirect = await Promise.resolve()
			.then(() => app(request(path)))
			.catch((error: unknown) => error);
		if (!isRedirect(redirect)) return expect.fail('Expected a sign-in redirect');
		const url = new URL(redirect.location, 'https://budge.test');
		expect(url.pathname).toBe('/sign-in');
		expect(url.searchParams.get('redirect')).toBe(path);
		expect(await signIn(request(redirect.location))).toEqual({ returnTo: path });
		expect(() => signIn(request(redirect.location, true))).toThrow(
			expect.objectContaining({ location: path })
		);
	});

	test.each([
		'https://outside.test',
		'//outside.test',
		'/\\outside.test',
		'/%2Foutside.test',
		'/%255Coutside.test',
		'/transactions/..//outside.test',
		'/transactions/%2e%2e//outside.test',
		'/\toutside.test',
		'/sign-in?redirect=/settings',
		'/%73ign-in',
		'/settings#ignored',
		'/settings?value=\r\nLocation: //outside.test'
	])('refuses %j', async (path) => {
		const link = '/sign-in?redirect=' + encodeURIComponent(path);
		expect(await signIn(request(link))).toEqual({ returnTo: '/' });
		expect(() => signIn(request(link, true))).toThrow(expect.objectContaining({ location: '/' }));
	});
});
