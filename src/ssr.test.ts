import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';

import { createServer, preview, type PreviewServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest';

const convexUrl = 'http://127.0.0.1:3210';

const frontendApi = 'clerk.budge.test';
const userId = 'user_test_owner';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const clerkEnv = {
	PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_live_${Buffer.from(`${frontendApi}$`).toString('base64')}`,
	CLERK_SECRET_KEY: 'sk_live_not_a_real_key',
	CLERK_JWT_KEY: publicKey.export({ type: 'spki', format: 'pem' }).toString()
};

function base64url(value: object) {
	return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function sessionCookie() {
	const now = Math.floor(Date.now() / 1000);
	const header = base64url({ alg: 'RS256', typ: 'JWT', kid: 'ins_test' });
	const payload = base64url({
		iss: `https://${frontendApi}`,
		sub: userId,
		sid: 'sess_test',
		azp: 'http://localhost',
		iat: now - 5,
		nbf: now - 5,
		exp: now + 60
	});
	const signature = createSign('RSA-SHA256')
		.update(`${header}.${payload}`)
		.sign(privateKey)
		.toString('base64url');
	return `__session=${header}.${payload}.${signature}; __client_uat=${String(now - 10)}`;
}

function silenceErrors() {
	const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
	onTestFinished(() => {
		logged.mockRestore();
	});
	return logged;
}

async function withEnv<T>(env: Record<string, string>, start: () => Promise<T>) {
	for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
	return await start().finally(() => vi.unstubAllEnvs());
}

function startBuiltApp() {
	return preview({
		configFile: 'vite.config.ts',
		logLevel: 'silent',
		preview: { port: 0, host: '127.0.0.1', open: false }
	});
}

function startApp(env: Record<string, string>) {
	return withEnv(env, async () => {
		const server = await createServer({
			configFile: 'vite.config.ts',
			logLevel: 'silent',
			server: { port: 0, host: '127.0.0.1', hmr: false, watch: null }
		});
		await server.listen();
		return server;
	});
}

function get(
	server: ViteDevServer | PreviewServer,
	path: string,
	signedIn: boolean,
	theme?: string
) {
	const address = server.httpServer?.address();
	assert(address && typeof address !== 'string');
	const { port } = address;
	const cookies = [signedIn && sessionCookie(), theme && `budge-theme=${theme}`].filter(Boolean);
	return fetch(`http://127.0.0.1:${String(port)}${path}`, {
		redirect: 'manual',
		headers: {
			accept: 'text/html',
			...(cookies.length > 0 && { cookie: cookies.join('; ') })
		}
	});
}

async function themeOf(server: ViteDevServer, theme: string | undefined) {
	const response = await get(server, '/sign-in', false, theme);
	expect(response.status).toBe(200);
	const html = await response.text();
	expect(html).not.toMatch(/\btry\s*\{/);
	return {
		opening: /<html[^>]*>/.exec(html)?.[0],
		head: html.slice(html.indexOf('<meta name="theme-color"'), html.indexOf('</head>'))
	};
}

function runThemeScript(head: string, deviceIsDark: boolean) {
	const [, script = ''] = /<script>(.*?)<\/script>/s.exec(head) ?? [];
	const shown = { dark: false, color: '' };
	runInNewContext(script, {
		matchMedia: () => ({ matches: deviceIsDark }),
		document: {
			documentElement: {
				classList: { toggle: (_name: string, dark: boolean) => (shown.dark = dark) }
			},
			querySelector: () => ({
				set content(color: string) {
					shown.color = color;
				}
			})
		}
	});
	return shown;
}

describe('server-rendered pages', () => {
	describe('with the app configured', () => {
		let server: ViteDevServer;
		beforeAll(async () => {
			server = await startApp({
				...clerkEnv,
				PUBLIC_CONVEX_URL: convexUrl
			});
		});
		afterAll(() => server.close());

		test('the signed-in Budget page is private and never cached', async () => {
			const response = await get(server, '/', true);
			expect(response.status).toBe(200);
			expect(response.headers.get('cache-control')).toBe('private, no-store');
		});

		test('the sign-in page is never cached', async () => {
			const response = await get(server, '/sign-in', false);
			expect(response.status).toBe(200);
			expect(response.headers.get('cache-control')).toBe('private, no-store');
		});

		test.each([
			['dark', '<html lang="en" class="dark">', '#0d0f13'],
			['light', '<html lang="en">', '#ffffff']
		])('an explicit %s theme renders without a script', async (theme, root, color) => {
			const { opening, head } = await themeOf(server, theme);
			expect(opening).toBe(root);
			expect(head).toContain(`<meta name="theme-color" content="${color}" />`);
			expect(head).not.toContain('<script');
		});

		test.each([undefined, 'system', 'sepia'])(
			'a %s theme follows the device before the first paint',
			async (theme) => {
				const { opening, head } = await themeOf(server, theme);
				expect(opening).toBe('<html lang="en">');
				for (const deviceIsDark of [true, false]) {
					const shown = runThemeScript(head, deviceIsDark);
					expect(shown).toEqual({
						dark: deviceIsDark,
						color: deviceIsDark ? '#0d0f13' : '#ffffff'
					});
				}
			}
		);
	});

	describe('when a signed-in page fails to render', () => {
		let server: ViteDevServer;
		beforeAll(async () => {
			const missingConvexUrlMakesTheShellThrow = { ...clerkEnv, PUBLIC_CONVEX_URL: '' };
			server = await startApp(missingConvexUrlMakesTheShellThrow);
		});
		afterAll(() => server.close());

		test('the error page renders privately with the render error, not a header clash', async () => {
			const logged = silenceErrors();

			const response = await get(server, '/', true);
			expect(response.status).toBe(500);
			expect(response.headers.get('cache-control')).toBe('private, no-store');
			expect(await response.text()).toContain('Internal Error');
			expect(String(logged.mock.calls)).toContain('PUBLIC_CONVEX_URL is not set.');
			expect(String(logged.mock.calls)).not.toContain('header is already set');
		});
	});

	describe('in a build deployed without the Convex URL in its runtime env', () => {
		let server: PreviewServer;
		beforeAll(async () => {
			const urlOnlyInTheBuildCommandAsConvexDeployGivesIt = {
				...process.env,
				PUBLIC_CONVEX_URL: convexUrl
			};
			await promisify(execFile)('node_modules/.bin/vite', ['build', '--logLevel', 'error'], {
				env: urlOnlyInTheBuildCommandAsConvexDeployGivesIt
			});
			const emptyNotUnsetSoADevelopersEnvLocalCantFillItIn = '';
			server = await withEnv(
				{ ...clerkEnv, PUBLIC_CONVEX_URL: emptyNotUnsetSoADevelopersEnvLocalCantFillItIn },
				startBuiltApp
			);
		}, 120_000);
		afterAll(() => server.close());

		test('uses the build-time Convex URL when runtime env omits it', async () => {
			const response = await get(server, '/', true);
			expect(response.status).toBe(200);
			expect(response.headers.get('cache-control')).toBe('private, no-store');
		});
	});
});
