import { clerkJSScriptUrl } from '@clerk/shared/loadClerkJsScript';

export const previewSignInPath = '/__e2e-sign-in';

export function previewSignInPage(publishableKey: string) {
	const script = clerkJSScriptUrl({ publishableKey });
	return new Response(
		`<!doctype html><script async crossorigin="anonymous" data-clerk-publishable-key="${publishableKey}" src="${script}" onload="Clerk.load()"></script>`,
		{ headers: { 'content-type': 'text/html' } }
	);
}
