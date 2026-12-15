import { expect, test } from 'vitest';
import { convexUrl } from './convexUrl';

test('a deployed build keeps its own URL even when the preview sets a local one', () => {
	expect(convexUrl('https://app.example.test', 'http://127.0.0.1:3210')).toBe(
		'https://app.example.test'
	);
});

test('a shared preview build accepts the local worker address', () => {
	expect(convexUrl('', 'http://127.0.0.1:51234')).toBe('http://127.0.0.1:51234');
});

test.each([
	undefined,
	'',
	'https://app.example.test',
	'http://127.0.0.1.example.test:51234',
	'http://127.0.0.1:51234@example.test',
	'http://127.0.0.1:51234/other'
])('an unbound build rejects %s as a runtime deployment', (runtime) => {
	expect(() => convexUrl('', runtime)).toThrow('PUBLIC_CONVEX_URL is not set.');
});
