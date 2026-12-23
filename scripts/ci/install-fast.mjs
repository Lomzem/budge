import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { withCleanup } from '../local/cleanup.ts';

if (existsSync('node_modules'))
	throw new Error(
		'Fast requires a clean checkout without node_modules. Use bun run check:fast here.'
	);

function install(cwd, ...flags) {
	const args = ['--no-env-file', 'install', '--ignore-scripts', ...flags];
	const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error('Fast dependency installation failed');
}

const root = Bun.JSONC.parse(await Bun.file('bun.lock').text());

function select(group, tools) {
	return Object.fromEntries(
		tools.map((tool) => {
			const version = group[tool];
			if (!version || root.packages[tool]?.[0] !== tool + '@' + version)
				throw new Error('Fast needs an exact locked version of ' + tool);
			return [tool, version];
		})
	);
}

const manifest = await Bun.file('package.json').json();
const fast = {
	name: manifest.name,
	dependencies: select(manifest.dependencies, ['convex']),
	devDependencies: select(manifest.devDependencies, ['globals', 'oxc-parser', 'oxfmt', 'oxlint'])
};

install('.', '--offline', '--lockfile-only', '--frozen-lockfile');
const dir = mkdtempSync('.fast-');
await withCleanup(
	async () => {
		copyFileSync('bun.lock', dir + '/bun.lock');
		await Bun.write(dir + '/package.json', JSON.stringify(fast));
		install(dir, '--offline', '--lockfile-only');

		const locked = Object.values(root.packages);
		const subset = Bun.JSONC.parse(await Bun.file(dir + '/bun.lock').text());
		for (const entry of Object.values(subset.packages)) {
			const [id, , , integrity] = entry;
			if (
				!integrity?.startsWith('sha512-') ||
				root.patchedDependencies?.[id] ||
				!locked.some((original) => Bun.deepEquals(original, entry))
			)
				throw new Error('Fast cannot install the original locked package ' + id);
		}

		install(dir, '--frozen-lockfile');
		renameSync(dir + '/node_modules', 'node_modules');
	},
	() => {
		rmSync(dir, { recursive: true, force: true });
	}
);
