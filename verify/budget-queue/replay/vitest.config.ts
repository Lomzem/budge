import { fileURLToPath } from 'node:url';

import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('../../..', import.meta.url));

export default defineConfig({
	root,
	plugins: [svelte({ configFile: false })],
	resolve: {
		alias: { $lib: `${root}src/lib`, $convex: `${root}convex` },
		conditions: ['browser', 'production']
	},
	ssr: { resolve: { conditions: ['browser', 'module', 'node', 'production'] } },
	mode: 'production',
	test: {
		environment: './verify/budget-queue/replay/environment.ts',
		include: ['verify/budget-queue/replay/**/*.replay.ts'],
		server: { deps: { inline: [/convex/, /svelte/, /esm-env/] } }
	}
});
