import { Option } from 'effect';

export function convexUrl(build: string, runtime: string | undefined) {
	if (build) return build;
	return Option.getOrThrowWith(
		Option.liftPredicate(runtime ?? '', (url) => /^http:\/\/127\.0\.0\.1:\d+$/.test(url)),
		() => new Error('PUBLIC_CONVEX_URL is not set.')
	);
}
