import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { TestInfo } from '@playwright/test';
import { z } from 'zod';
import { workersMarker } from '../scripts/local/build-marker';
import { waitFor } from '../scripts/local/processes';

const localOrigin = z.string().regex(/^http:\/\/127\.0\.0\.1:\d+$/);
const workerBackend = z.object({
	dir: z.string().startsWith('/'),
	convexUrl: localOrigin,
	baseURL: localOrigin
});

export type WorkerBackend = z.infer<typeof workerBackend>;

export function workerBackends(json = process.env.E2E_WORKER_BACKENDS) {
	if (!json) return undefined;
	const backends = z.array(workerBackend).min(1).parse(JSON.parse(json));
	for (const field of ['dir', 'convexUrl', 'baseURL'] as const) {
		if (new Set(backends.map((backend) => backend[field])).size !== backends.length)
			throw new Error(`E2E workers need separate backends; ${field} repeats.`);
	}
	return backends;
}

interface AssignedWorker {
	config: Pick<TestInfo['config'], 'workers'>;
	parallelIndex: number;
	project: { use: { baseURL?: string | undefined } };
}

export async function workersReady() {
	const dir = process.env.E2E_BUILD_DIR;
	if (!dir) return;
	await waitFor(
		'the worker backends and browser',
		120,
		() => existsSync(join(dir, workersMarker)),
		25
	);
}

export function backendFor({ config, parallelIndex, project }: AssignedWorker): WorkerBackend {
	const backends = workerBackends();
	if (!backends) {
		if (config.workers !== 1) throw new Error('E2E tests share a backend; run with --workers=1.');
		return {
			dir: process.cwd(),
			convexUrl: process.env.PUBLIC_CONVEX_URL ?? '',
			baseURL: project.use.baseURL ?? ''
		};
	}
	const backend = backends[parallelIndex];
	if (!backend || backends.length < config.workers)
		throw new Error(
			`${String(config.workers)} E2E workers cannot share ${String(backends.length)} backends.`
		);
	return backend;
}
