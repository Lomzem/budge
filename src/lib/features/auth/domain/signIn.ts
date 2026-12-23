export function signInQuery(url: URL) {
	const path = url.pathname + url.search;
	return path === '/' ? '' : `?redirect=${encodeURIComponent(path)}`;
}

export function returnPath(url: URL) {
	const path = url.searchParams.get('redirect');
	if (!path || !/^\/(?:bank|settings|transactions(?:\/[\w-]+)?)?(?:\?[^#\\\p{Cc}]*)?$/u.test(path))
		return '/';
	const target = new URL(path, url.origin);
	return target.pathname + target.search;
}
