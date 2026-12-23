import type { ComponentInternals } from 'svelte';
import { effect_root, render_effect } from 'svelte/internal/client';

import type { Id } from '../../../convex/_generated/dataModel';
import type { OpenPage, OpenRegister } from './open-page';
import Page from './page.svelte';
import Register from './register.svelte';

export function openRegister(accountId: Id<'accounts'>) {
	let register: OpenRegister | undefined;
	const leave = effect_root(() => {
		Register({} as ComponentInternals, {
			accountId,
			onopen: (opened: OpenRegister) => {
				register = opened;
			}
		});
		render_effect(() => [
			register?.sections,
			register?.selected,
			register?.bulkBlocked,
			register?.approveAllBlocked,
			register?.triage.card,
			register?.triage.left
		]);
	});
	if (register === undefined) throw new Error('The page did not open a register.');
	return { register, leave };
}

export function openHeadless(accountId: Id<'accounts'>, webSocketConstructor: typeof WebSocket) {
	let opened: OpenPage | undefined;
	const close = effect_root(() => {
		Page({} as ComponentInternals, {
			accountId,
			webSocketConstructor,
			onopen: (page: OpenPage) => {
				opened = page;
			}
		});
		render_effect(() => [opened?.composer.outgoing, opened?.composer.refused]);
	});
	if (opened === undefined) throw new Error('The page did not open.');
	return { page: opened, close };
}
