import { existsSync } from 'node:fs';

export function preinstalledBrowserChannel(
	hostedLinux: boolean,
	executable = '/opt/google/chrome/chrome'
) {
	return hostedLinux && existsSync(executable) ? 'chrome' : undefined;
}
