import type { Environment } from 'vitest/runtime';

export default {
	name: 'browser-compiled',
	viteEnvironment: 'client',
	setup() {
		return { teardown: () => undefined };
	}
} satisfies Environment;
