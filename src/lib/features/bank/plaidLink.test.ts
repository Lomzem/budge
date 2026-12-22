import { afterEach, expect, test, vi } from 'vitest';

import { openPlaidLink } from './plaidLink';

afterEach(() => {
	vi.unstubAllGlobals();
});

test('Plaid distinguishes cancellation from a failed exit without exposing the error code', async () => {
	let error: { error_code: string } | null = null;
	const Plaid: NonNullable<Window['Plaid']> = {
		create: ({ onExit }) => ({
			open: () => {
				onExit(error);
			},
			destroy: vi.fn()
		})
	};
	vi.stubGlobal('window', { Plaid });
	vi.stubGlobal('document', {
		createElement: () => ({}),
		head: {
			append: (script: { onload: () => void }) => {
				script.onload();
			}
		}
	});

	expect(await openPlaidLink('synthetic')).toBe('exit');
	error = { error_code: 'SYNTHETIC_ERROR' };
	expect(await openPlaidLink('synthetic')).toBe('failed');
});
