import { fileURLToPath } from 'node:url';

import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const doors = `${root}verify/transactions-queue/replay/doors`;
const features = `${root}src/lib/features`;

export default defineConfig({
	root,
	plugins: [svelte({ configFile: false })],
	resolve: {
		alias: {
			'$app/navigation': `${doors}/app-navigation.ts`,
			'$app/state': `${doors}/app-state.ts`,
			'$lib/features/accounts': `${features}/accounts/accounts.svelte.ts`,
			'$lib/features/budget': `${features}/budget/availableNow.svelte.ts`,
			'$lib/features/shell': `${features}/shell/shellQueries.svelte.ts`,
			$lib: `${root}src/lib`,
			$convex: `${root}convex`
		},
		conditions: ['browser', 'production']
	},
	ssr: { resolve: { conditions: ['browser', 'module', 'node', 'production'] } },
	mode: 'production',
	test: {
		environment: './verify/budget-queue/replay/environment.ts',
		include: ['verify/transactions-queue/replay/**/*.replay.ts'],
		server: { deps: { inline: [/convex/, /svelte/, /esm-env/] } }
	}
});
