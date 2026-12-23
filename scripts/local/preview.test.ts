import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, onTestFinished, test, vi } from 'vitest';

import { buildMarker } from './build-marker';
import { previewSignInPath } from './preview-sign-in';
import { freePort, sleep } from './processes';

test('each worker preview must announce its exact origin and uses its own backend', async () => {
	vi.stubEnv('TZ', process.env.TZ);
	const backends = [14237, 14241].map((port) => ({
		dir: '/shard/' + String(port),
		convexUrl: 'http://127.0.0.1:' + String(port - 2),
		baseURL: 'http://127.0.0.1:' + String(port)
	}));
	vi.stubEnv('E2E_WORKER_BACKENDS', JSON.stringify(backends));
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});

	const { default: config } = await import('../../playwright.config');
	const servers = config.webServer;
	if (!Array.isArray(servers)) throw new Error('Expected one preview server per worker.');
	expect(servers).toHaveLength(backends.length);
	for (const [index, { convexUrl, baseURL }] of backends.entries()) {
		const server = servers[index];
		expect(server?.port).toBeUndefined();
		expect(server?.url).toBeUndefined();
		expect(server?.env).toEqual({ PUBLIC_CONVEX_URL: convexUrl });
		const ready = server?.wait?.stdout;
		if (!ready) throw new Error('Missing preview startup signal.');
		expect(`  ➜  Local:   ${baseURL}/\n`).toMatch(ready);
		expect(`  ➜  Local:   ${baseURL}0/\n`).not.toMatch(ready);
		expect(`  ➜  Local:   ${baseURL.replace('127.0.0.1', 'localhost')}/\n`).not.toMatch(ready);
	}
});

test('a prebuilt preview serves the Clerk sign-in page before the build and holds other requests for the finished build', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'budge-preview-'));
	const port = await freePort(14300);
	const publishableKey = 'pk_test_' + btoa('clerk.example.com$');
	const preview = spawn('bun', ['--no-env-file', 'scripts/local/preview.ts', String(port)], {
		env: {
			...process.env,
			E2E_PREBUILT: '1',
			E2E_BUILD_DIR: dir,
			PUBLIC_CLERK_PUBLISHABLE_KEY: publishableKey
		},
		stdio: ['ignore', 'pipe', 'inherit']
	});
	onTestFinished(async () => {
		const closed = once(preview, 'close');
		preview.kill('SIGTERM');
		await closed;
		rmSync(dir, { recursive: true, force: true });
	});
	const [announced] = (await once(preview.stdout, 'data')) as [Buffer];
	expect(announced.toString()).toContain(`http://127.0.0.1:${String(port)}/`);

	const page = fetch(`http://127.0.0.1:${String(port)}/budget`).then((response) => response.text());
	const server = join(dir, '.svelte-kit/output/server');
	mkdirSync(server, { recursive: true });
	writeFileSync(join(server, 'manifest-full.js'), "export const manifest = 'finished build';\n");
	writeFileSync(
		join(server, 'index.js'),
		`export class Server {
			constructor(manifest) { this.manifest = manifest; }
			async init() {}
			respond(request) { return new Response(this.manifest + ' ' + new URL(request.url).pathname); }
		}\n`
	);
	await expect(Promise.race([page, sleep(300).then(() => 'held')])).resolves.toBe('held');
	const signIn = await fetch(`http://127.0.0.1:${String(port)}${previewSignInPath}`);
	expect(signIn.headers.get('content-type')).toContain('text/html');
	await expect(signIn.text()).resolves.toContain(
		'src="https://clerk.example.com/npm/@clerk/clerk-js'
	);
	writeFileSync(join(dir, buildMarker), '');
	await expect(page).resolves.toBe('finished build /budget');
});
