import { expect, test, vi } from 'vitest';

import type { Id } from '$convex/_generated/dataModel';

import type { ComposerHost } from './composer.svelte';
import { reconcileOutgoing } from './domain/rowOperations';
import type { Creation } from './submission';

const answers: ((id: string) => void)[] = [];
vi.mock('convex-svelte', () => ({
	useMutation: () => () =>
		new Promise((answer) => {
			answers.push(answer);
		})
}));

const { Composer } = await import('./composer.svelte');

const coffee = {
	accountId: 'checking',
	date: '2026-10-15',
	amount: -500,
	payeeName: 'Cafe',
	categoryId: 'coffee'
};
const saved = (id: string) => ({ ...coffee, id, approved: true });

function openRegister() {
	const composer = new Composer();
	const savedIds = new Set<Id<'transactions'>>();
	composer.attach({ savedIds, onadded: vi.fn() } as unknown as ComposerHost);
	const add = () => {
		composer.editorHost.oncreate({ shown: coffee } as unknown as Creation);
	};
	const pendingBeside = (...ids: string[]) =>
		reconcileOutgoing(composer.outgoing, ids.map(saved)).length;
	return { add, pendingBeside };
}

test('an identical Transaction added while the list hides the first one stays pending beside it', async () => {
	const { add, pendingBeside } = openRegister();
	add();
	answers.shift()?.('first');
	await vi.waitFor(() => {
		expect(pendingBeside()).toBe(0);
	});

	add();
	expect(pendingBeside('first')).toBe(1);
	expect(pendingBeside('first', 'second')).toBe(0);
});
