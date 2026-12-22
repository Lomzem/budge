import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { Server as SvelteKitServer, SSRManifest } from '@sveltejs/kit';

import * as Result from 'effect/Result';

import { buildMarker } from './build-marker';
import { previewSignInPage, previewSignInPath } from './preview-sign-in';
import { exitCode, portInUse, waitFor } from './processes';

interface BunHttpServer {
	stop(closeActiveConnections?: boolean): Promise<void>;
}

interface BunRuntime {
	file(path: string): Blob;
	serve(options: {
		hostname: string;
		port: number;
		idleTimeout: number;
		fetch(request: Request): Response | Promise<Response>;
	}): BunHttpServer;
}

interface ServerModule {
	Server: new (manifest: SSRManifest) => SvelteKitServer;
}

interface ManifestModule {
	manifest: SSRManifest;
}

interface StaticAsset {
	filePath: string;
	immutable: boolean;
}

const collision = "This run's preview port was claimed; allocate a new run-owned port.";
const immutablePrefix = `_app${sep}immutable${sep}`;
const viteMetadataPrefix = `.vite${sep}`;

function getBunRuntime(): BunRuntime | undefined {
	const candidate = Reflect.get(globalThis, 'Bun') as unknown;
	if (
		typeof candidate === 'object' &&
		candidate !== null &&
		'serve' in candidate &&
		'file' in candidate &&
		typeof candidate.serve === 'function' &&
		typeof candidate.file === 'function'
	)
		return candidate as BunRuntime;
	return undefined;
}

function resolveStaticAsset(clientDir: string, pathname: string): StaticAsset | undefined {
	const decoded = Result.getOrUndefined(Result.try(() => decodeURIComponent(pathname)));
	if (decoded === undefined || decoded.includes('\0')) return undefined;
	const candidate = resolve(clientDir, decoded.replace(/^\/+/, ''));
	const rel = relative(clientDir, candidate);
	if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
	if (rel === '.vite' || rel.startsWith(viteMetadataPrefix)) return undefined;
	const stats = Result.getOrUndefined(Result.try(() => statSync(candidate)));
	if (!stats?.isFile()) return undefined;
	return { filePath: candidate, immutable: rel.startsWith(immutablePrefix) };
}

function staticResponse(bun: BunRuntime, asset: StaticAsset, headOnly: boolean) {
	const file = bun.file(asset.filePath);
	const headers = new Headers();
	if (asset.immutable) headers.set('cache-control', 'public, max-age=31536000, immutable');
	if (!headOnly) return new Response(file, { headers });
	headers.set('content-type', file.type);
	headers.set('content-length', String(file.size));
	return new Response(null, { status: 200, headers });
}

function stringEnv() {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (typeof value === 'string') env[key] = value;
	}
	return env;
}

async function loadApp(bun: BunRuntime, outputDir: string) {
	const clientDir = join(outputDir, 'client');
	const serverDir = join(outputDir, 'server');
	const { Server } = (await import(
		pathToFileURL(join(serverDir, 'index.js')).href
	)) as ServerModule;
	const { manifest } = (await import(
		pathToFileURL(join(serverDir, 'manifest-full.js')).href
	)) as ManifestModule;
	const app = new Server(manifest);
	await app.init({
		env: stringEnv(),
		read: (file) => {
			const clientPath = join(clientDir, file);
			return bun.file(existsSync(clientPath) ? clientPath : join(serverDir, file)).stream();
		}
	});
	return (request: Request) => {
		if (request.method === 'GET' || request.method === 'HEAD') {
			const asset = resolveStaticAsset(clientDir, new URL(request.url).pathname);
			if (asset) return staticResponse(bun, asset, request.method === 'HEAD');
		}
		return app.respond(request, { getClientAddress: () => '127.0.0.1' });
	};
}

function servePrebuilt(bun: BunRuntime, port: number, buildDir: string) {
	const app = waitFor('the build', 120, () => existsSync(join(buildDir, buildMarker)), 25).then(
		() => loadApp(bun, resolve(buildDir, '.svelte-kit/output'))
	);
	app.catch((error: unknown) => {
		console.error(error);
		process.exit(1);
	});
	const served = Result.try(() =>
		bun.serve({
			hostname: '127.0.0.1',
			port,
			idleTimeout: 0,
			fetch: async (request) =>
				new URL(request.url).pathname === previewSignInPath
					? previewSignInPage(process.env.PUBLIC_CLERK_PUBLISHABLE_KEY ?? '')
					: (await app)(request)
		})
	);
	if (Result.isFailure(served)) {
		const error = served.failure;
		if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE')
			throw new Error(collision, { cause: error });
		throw error;
	}
	const httpServer = served.success;
	function shutdown() {
		void httpServer.stop(true).finally(() => {
			process.exit(0);
		});
	}
	process.once('SIGINT', shutdown);
	process.once('SIGTERM', shutdown);
	console.log(`  ➜  Local:   http://127.0.0.1:${String(port)}/`);
}

async function runVitePreview(port: number) {
	const child = spawn(
		'bun',
		['run', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
		{
			stdio: ['inherit', 'inherit', 'pipe']
		}
	);
	child.stderr.on('data', (chunk: Buffer) => {
		const message = chunk.toString();
		process.stderr.write(message.includes('already in use') ? `${collision}\n` : message);
	});
	process.exitCode = await exitCode(child);
}

const port = Number(process.argv[2]);
if (await portInUse(port)) throw new Error(collision);
const buildDir = process.env.E2E_BUILD_DIR;
const bun = process.env.E2E_PREBUILT === '1' ? getBunRuntime() : undefined;
if (bun && buildDir) servePrebuilt(bun, port, buildDir);
else await runVitePreview(port);
