import { globSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { lint } from './rules/svelte.mjs';

const paths = process.argv.slice(2).map((f) => relative('.', f));
const scanAll =
	!paths.length ||
	paths.some((f) =>
		/^(?:scripts\/lint\/|src\/app\.css|src\/lib\/features\/shell\/shellQueries|components\.json|svelte\.config|oxlint\.config)/.test(
			f
		)
	);
const files = scanAll
	? globSync(
			[
				'src/**/*.{svelte,js,ts}',
				'convex/**/*.ts',
				'scripts/**/*.{js,mjs,ts}',
				'e2e/**/*.ts',
				'verify/**/*.{svelte,js,mjs,ts}',
				'*.{ts,js,mjs}'
			],
			{ exclude: ['convex/_generated/**'] }
		)
	: paths.filter((f) => /\.(svelte|[cm]?[jt]s)$/.test(f) && !f.startsWith('convex/_generated/'));
if (scanAll && !files.some((file) => file.endsWith('.svelte')))
	throw new Error('No Svelte components found');
for (const file of files) {
	for (const { line, column, rule, message } of lint(file, readFileSync(file, 'utf8'))) {
		console.error(`${file}:${String(line)}:${String(column)} ${rule} ${message}`);
		process.exitCode = 1;
	}
}
