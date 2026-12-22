import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const previewOnly = process.env.BUDGE_PREVIEW_ONLY === '1' && !process.env.VERCEL;
const require = createRequire(import.meta.url);
const bitsUiImport = /(?<=^|[;\r\n])([ \t]*)import\s*\{([^}]+)\}\s*from\s*(['"])bits-ui\3/g;
const reExport = /export\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g;
const namedSpecifier = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/;

const featureDoor = /\/src\/lib\/features\/[^/]+\/index\.ts$/;

interface ExportTarget {
	exported: string;
	source: string;
}

interface NamedBinding {
	imported: string;
	local: string;
}

function parseNamedBindings(specifierList: string): NamedBinding[] | undefined {
	const bindings: NamedBinding[] = [];
	for (const raw of specifierList.split(',')) {
		const spec = raw.trim();
		if (!spec) continue;
		const match = namedSpecifier.exec(spec);
		if (!match?.[1]) return undefined;
		bindings.push({ imported: match[1], local: match[2] ?? match[1] });
	}
	return bindings.length ? bindings : undefined;
}

function loadBitsUiExports() {
	const distDir = dirname(require.resolve('bits-ui'));
	const targets = new Map<string, ExportTarget>();
	for (const relativeEntry of ['bits/index.js', 'shared/index.js']) {
		const entryPath = resolve(distDir, relativeEntry);
		const entryDir = dirname(entryPath);
		for (const match of readFileSync(entryPath, 'utf8').matchAll(reExport)) {
			const specifiers = match[1];
			const target = match[2];
			if (!specifiers || !target?.startsWith('.')) continue;
			const bindings = parseNamedBindings(specifiers);
			if (!bindings) continue;
			const source = resolve(entryDir, target);
			for (const binding of bindings)
				targets.set(binding.local, { exported: binding.imported, source });
		}
	}
	return targets;
}

function rewriteBitsUiImport(
	full: string,
	indent: string,
	specifierList: string,
	targets: ReadonlyMap<string, ExportTarget>
) {
	const bindings = parseNamedBindings(specifierList);
	if (!bindings) return full;
	const grouped = new Map<string, string[]>();
	for (const binding of bindings) {
		const target = targets.get(binding.imported);
		if (!target) return full;
		const clause =
			target.exported === binding.local
				? target.exported
				: `${target.exported} as ${binding.local}`;
		const list = grouped.get(target.source);
		if (list) list.push(clause);
		else grouped.set(target.source, [clause]);
	}
	return [...grouped.entries()]
		.map(
			([source, clauses]) =>
				`${indent}import { ${clauses.join(', ')} } from ${JSON.stringify(source)}`
		)
		.join(';\n');
}

function bitsUiDirectImports(): Plugin {
	const targets = loadBitsUiExports();
	return {
		name: 'bits-ui-direct-imports',
		transform(code, id) {
			if (id.includes('node_modules') || !code.includes('bits-ui')) return undefined;
			const rewritten = code.replace(bitsUiImport, (full, indent: string, specifiers: string) =>
				rewriteBitsUiImport(full, indent, specifiers, targets)
			);
			return rewritten === code ? undefined : { code: rewritten, map: null };
		}
	};
}

export default defineConfig(({ isPreview }) => ({
	plugins: isPreview ? [sveltekit()] : [tailwindcss(), sveltekit(), bitsUiDirectImports()],
	build: {
		...(previewOnly ? { minify: false, reportCompressedSize: false, sourcemap: false } : {}),
		rolldownOptions: {
			treeshake: { moduleSideEffects: [{ test: featureDoor, sideEffects: false }] }
		}
	},
	test: {
		projects: [
			{
				test: {
					name: 'domain',
					environment: 'node',

					env: { TZ: 'America/Los_Angeles' },
					include: ['src/lib/features/*/domain/**/*.test.ts', 'src/lib/shared/domain/**/*.test.ts']
				}
			},
			{
				test: {
					name: 'lib',
					environment: 'node',
					include: ['src/lib/{features,shared}/**/*.test.ts'],
					exclude: ['**/domain/**/*.test.ts']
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
}));
