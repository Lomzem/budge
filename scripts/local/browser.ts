import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const HEADLESS_SHELL = 'chromium-headless-shell';

function headlessShellRevision() {
	const playwright = dirname(
		createRequire(import.meta.url).resolve('playwright-core/package.json')
	);
	const { browsers } = JSON.parse(readFileSync(join(playwright, 'browsers.json'), 'utf8')) as {
		browsers: { name: string; revision: string }[];
	};
	const revision = browsers.find(({ name }) => name === HEADLESS_SHELL)?.revision;
	if (!revision) throw new Error('Playwright lists no headless shell.');
	return revision;
}

export function headlessShellInstalled(browsersPath: string) {
	const directory = HEADLESS_SHELL.replaceAll('-', '_') + '-' + headlessShellRevision();
	return existsSync(join(browsersPath, directory, 'INSTALLATION_COMPLETE'));
}
