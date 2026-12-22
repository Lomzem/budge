import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, closeSync, constants, openSync, statSync, writeFileSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { TestRuntime } from './backend';
import { withCleanup } from './cleanup';
import release from './convex-release.json';
import { exitCode, sleep } from './processes';

const assets: Readonly<Record<string, { name: string; size: number; sha256: string }>> =
	release.assets;

class TransientDownloadError extends Error {}

function downloadFailed(): never {
	throw new Error('Backend download failed.');
}

function transientDownloadFailed(cause?: unknown): never {
	throw new TransientDownloadError('Backend download failed.', { cause });
}

function isServerError(status: number) {
	return status >= 500 && status < 600;
}

function releaseAssetUrl(redirect: Response) {
	const location = URL.parse(redirect.headers.get('location') ?? '');
	if (
		redirect.status !== 302 ||
		location?.protocol !== 'https:' ||
		location.host !== 'release-assets.githubusercontent.com' ||
		location.username ||
		location.password
	)
		throw new Error('Unexpected backend download redirect.');
	return location;
}

async function downloadOnce(url: string, size: number) {
	const signal = AbortSignal.timeout(45000);
	const redirect = await fetch(url, { signal, credentials: 'omit', redirect: 'manual' }).catch(
		transientDownloadFailed
	);
	if (isServerError(redirect.status)) transientDownloadFailed();
	const location = releaseAssetUrl(redirect);
	const response = await fetch(location, { signal, credentials: 'omit', redirect: 'error' }).catch(
		transientDownloadFailed
	);
	if (isServerError(response.status)) transientDownloadFailed();
	if (
		response.status !== 200 ||
		response.headers.get('content-length') !== String(size) ||
		response.headers.has('content-encoding')
	)
		downloadFailed();
	return new Uint8Array(await response.arrayBuffer().catch(transientDownloadFailed));
}

function download(name: string, size: number) {
	const url =
		'https://github.com/convex/convex-backend/releases/download/' + release.version + '/' + name;
	return downloadOnce(url, size).catch(async (error: unknown) => {
		if (!(error instanceof TransientDownloadError)) throw error;
		await sleep(500);
		return downloadOnce(url, size);
	});
}

async function readWhole(file: FileHandle, size: number) {
	const stats = await file.stat();
	if (!stats.isFile() || stats.size !== size) return undefined;
	const bytes = new Uint8Array(size);
	const { bytesRead } = await file.read(bytes);
	return bytesRead === size ? bytes : undefined;
}

async function readArchive(path: string, size: number) {
	if (!isAbsolute(path)) throw new Error('Expected an absolute backend archive path.');
	const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
	const bytes = await open(path, flags)
		.then((file) =>
			withCleanup(
				() => readWhole(file, size),
				() => file.close()
			)
		)
		.catch(() => undefined);
	if (bytes === undefined) throw new Error('Invalid backend archive.');
	return bytes;
}

async function verifiedArchive(path?: string) {
	const asset = assets[process.platform + '-' + process.arch];
	if (!asset) throw new Error('Unsupported shard platform.');
	const bytes = await (path === undefined
		? download(asset.name, asset.size)
		: readArchive(path, asset.size));
	if (createHash('sha256').update(bytes).digest('hex') !== asset.sha256)
		throw new Error('Backend archive failed integrity check.');
	return bytes;
}

if (import.meta.main) {
	const output = process.argv[2];
	if (!output || !isAbsolute(output)) throw new Error('Expected an absolute backend archive path.');
	writeFileSync(output, await verifiedArchive(), { flag: 'wx', mode: 0o600 });
}

export async function installShardBinary(dir: string, test: TestRuntime) {
	const bytes = await verifiedArchive(process.env.E2E_CONVEX_ARCHIVE);
	test.ensureOpen();
	const archive = join(dir, 'backend.zip');
	writeFileSync(archive, bytes, { flag: 'wx', mode: 0o600 });
	const binary = join(dir, 'convex-local-backend');
	const output = openSync(binary, 'wx', 0o600);
	await withCleanup(
		async () => {
			const unzip = spawn('/usr/bin/unzip', ['-p', 'backend.zip', 'convex-local-backend'], {
				cwd: dir,
				env: {},
				detached: true,
				stdio: ['ignore', output, 'ignore']
			});
			test.track(unzip);
			const result = exitCode(unzip);
			await once(unzip, 'spawn');
			if ((await result) !== 0 || !statSync(binary).size)
				throw new Error('Missing backend executable.');
		},
		() => {
			closeSync(output);
		}
	);
	chmodSync(binary, 0o500);
	return { binary, backendVersion: release.version };
}
