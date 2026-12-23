import type { ComponentInternals } from 'svelte';
import { effect_root, render_effect } from 'svelte/internal/client';

import type { OpenBudget } from './open-budget';
import Page from './page.svelte';

export function openHeadless(month: string, webSocketConstructor: typeof WebSocket) {
	let opened: OpenBudget | undefined;
	const close = effect_root(() => {
		Page({} as ComponentInternals, {
			month,
			webSocketConstructor,
			onopen: (budget: OpenBudget) => {
				opened = budget;
			}
		});
		render_effect(() => [opened?.view, opened?.shown, opened?.stale]);
	});
	if (opened === undefined) throw new Error('The page did not open a budget.');
	return { budget: opened, close };
}
