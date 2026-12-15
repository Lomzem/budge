import type { Config } from '@sveltejs/kit';
import adapter from '@sveltejs/adapter-vercel';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const vercel = adapter({ runtime: 'nodejs24.x' });
const previewOnly = process.env.BUDGE_PREVIEW_ONLY === '1' && !process.env.VERCEL;

const config = {
	preprocess: vitePreprocess(),
	compilerOptions: {
		runes: true
	},
	kit: {
		adapter: previewOnly ? { ...vercel, adapt: () => Promise.resolve() } : vercel,
		alias: { $convex: 'convex' },
		typescript: {
			config: (tsconfig) => {
				const include = tsconfig.include as string[];
				include.push(
					'../svelte.config.ts',
					'../playwright.config.ts',
					'../e2e/**/*.ts',
					'../scripts/**/*.ts'
				);
			}
		}
	}
} satisfies Config;

export default config;
