export function withCleanup<T>(run: () => T | Promise<T>, cleanup: () => unknown) {
	return Promise.resolve().then(run).finally(cleanup);
}
