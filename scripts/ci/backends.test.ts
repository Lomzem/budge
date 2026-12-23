import { afterEach, expect, test, vi } from 'vitest';
import { backendFor } from '../../e2e/backends';

afterEach(() => {
	vi.unstubAllEnvs();
});

const backends = [1, 2, 3].map((id) => ({
	dir: '/shard/' + String(id),
	convexUrl: 'http://127.0.0.1:1200' + String(id),
	baseURL: 'http://127.0.0.1:1300' + String(id)
}));

function worker(workers: number, parallelIndex: number) {
	return {
		config: { workers },
		parallelIndex,
		project: { use: { baseURL: 'http://localhost:4173' } }
	};
}

test('a run without assigned backends allows only one worker', () => {
	vi.stubEnv('E2E_WORKER_BACKENDS', undefined);
	vi.stubEnv('PUBLIC_CONVEX_URL', 'http://127.0.0.1:3210');
	expect(backendFor(worker(1, 0))).toEqual({
		dir: process.cwd(),
		convexUrl: 'http://127.0.0.1:3210',
		baseURL: 'http://localhost:4173'
	});
	expect(() => backendFor(worker(2, 0))).toThrow('--workers=1');
});

test('each parallel worker uses only its own backend', () => {
	vi.stubEnv('E2E_WORKER_BACKENDS', JSON.stringify(backends));
	expect([0, 1, 2].map((index) => backendFor(worker(3, index)))).toEqual(backends);
	expect(() => backendFor(worker(4, 0))).toThrow('4 E2E workers cannot share 3 backends');
});

test.each(['dir', 'convexUrl', 'baseURL'] as const)('workers cannot share a %s', (field) => {
	const [first, second] = backends;
	const shared = [first, { ...second, [field]: first?.[field] }];
	vi.stubEnv('E2E_WORKER_BACKENDS', JSON.stringify(shared));
	expect(() => backendFor(worker(2, 0))).toThrow(field + ' repeats');
});

test('workers refuse a backend outside this machine', () => {
	vi.stubEnv(
		'E2E_WORKER_BACKENDS',
		JSON.stringify([{ ...backends[0], convexUrl: 'https://example.convex.cloud' }])
	);
	expect(() => backendFor(worker(1, 0))).toThrow();
});
