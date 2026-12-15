import { expect, onTestFinished, test, vi } from 'vitest';

test('an owned prebuilt preview requires Vite to announce the exact browser origin', async () => {
	vi.stubEnv('TZ', process.env.TZ);
	vi.stubEnv('E2E_PREBUILT', '1');
	vi.stubEnv('E2E_OWN_PREVIEW', '1');
	vi.stubEnv('E2E_PREVIEW_PORT', '14237');
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});

	const { default: config } = await import('../../playwright.config');
	const server = config.webServer;
	if (!server || Array.isArray(server)) throw new Error('Expected a single preview server.');
	expect(server.port).toBeUndefined();
	expect(server.url).toBeUndefined();
	expect(config.use?.baseURL).toBe('http://127.0.0.1:14237');
	const ready = server.wait?.stdout;
	if (!ready) throw new Error('Missing preview startup signal.');
	expect('  ➜  Local:   http://127.0.0.1:14237/\n').toMatch(ready);
	expect('  ➜  Local:   http://127.0.0.1:14238/\n').not.toMatch(ready);
	expect('  ➜  Local:   http://localhost:14237/\n').not.toMatch(ready);
});
