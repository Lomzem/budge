export function goto(path: string) {
	location.href = new URL(path, location.href).href;
	return Promise.resolve();
}
