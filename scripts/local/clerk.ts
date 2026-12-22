import { clerk, clerkSetup } from '@clerk/testing/playwright';
import type { Page } from '@playwright/test';

import { previewSignInPath } from './preview-sign-in';

export async function setUpClerkTesting(publishableKey: string | undefined) {
	if (!publishableKey) throw new Error('PUBLIC_CLERK_PUBLISHABLE_KEY is not set.');
	await clerkSetup({ publishableKey });
}

async function createTicket(userId: string) {
	const response = await fetch('https://api.clerk.com/v1/sign_in_tokens', {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${process.env.CLERK_SECRET_KEY ?? ''}`,
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({ user_id: userId, expires_in_seconds: 300 }),
		redirect: 'error',
		signal: AbortSignal.timeout(10_000)
	});
	if (!response.ok)
		throw new Error(`the Clerk API answered ${String(response.status)} for a sign-in token`);
	const { token } = (await response.json()) as { token: string };
	return token;
}

export async function signInAsTestUser(page: Page, emailAddress: string) {
	const userId = process.env.E2E_CLERK_USER_ID;
	const prebuilt = process.env.E2E_PREBUILT === '1' && Boolean(process.env.E2E_BUILD_DIR);
	const path = prebuilt ? previewSignInPath : '/sign-in';
	const [ticket] = await Promise.all([
		userId ? createTicket(userId) : undefined,
		page.goto(path, { waitUntil: 'domcontentloaded' })
	]);
	if (!ticket) {
		await clerk.signIn({ page, emailAddress });
		return;
	}
	await clerk.signIn({ page, signInParams: { strategy: 'ticket', ticket } });
	await page.waitForFunction(() => Boolean(window.Clerk.user));
}
