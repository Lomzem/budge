import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

const previewOnly = process.env.BUDGE_PREVIEW_ONLY === '1' && !process.env.VERCEL;

export default defineConfig({
	plugins: [tailwindcss(), sveltekit()],
	...(previewOnly
		? { build: { minify: false, reportCompressedSize: false, sourcemap: false } }
		: {}),
	test: {
		projects: [
			{
				test: {
					name: 'domain',
					environment: 'node',

					env: { TZ: 'America/Los_Angeles' },
					include: ['src/lib/domain/**/*.test.ts']
				}
			},
			{
				test: {
					name: 'lib',
					environment: 'node',
					include: ['src/lib/*.test.ts']
				}
			},
			{
				test: {
					name: 'ssr',
					environment: 'node',
					include: ['src/ssr.test.ts'],

					testTimeout: 30_000,
					hookTimeout: 60_000
				}
			},
			{
				test: {
					name: 'scripts',
					environment: 'node',
					include: ['scripts/**/*.test.ts'],
					exclude: ['scripts/lint/**/*.test.ts'],
					testTimeout: 30_000
				}
			},
			{
				test: {
					name: 'policy',
					environment: 'node',
					include: ['scripts/lint/**/*.test.ts'],
					testTimeout: 30000,
					hookTimeout: 30000
				}
			},
			{
				test: {
					name: 'convex',
					environment: 'edge-runtime',
					include: ['convex/**/*.test.ts'],
					server: { deps: { inline: ['convex-test'] } }
				}
			}
		]
	}
});
