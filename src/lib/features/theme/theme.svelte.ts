import { createContext } from 'svelte';
import { on } from 'svelte/events';

import { THEME_COLORS, THEME_COOKIE, themeChoice, type ThemeChoice } from './domain/themeScript';

const SYSTEM_DARK = '(prefers-color-scheme: dark)';
const ONE_YEAR_SECONDS = 31_536_000;
const storedTheme = new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`);

function switchInstantly(dark: boolean) {
	const root = document.documentElement;
	if (root.classList.contains('dark') === dark) return;
	root.classList.add('theme-switching');
	root.classList.toggle('dark', dark);
	getComputedStyle(root).getPropertyValue('color');
	requestAnimationFrame(() => {
		root.classList.remove('theme-switching');
	});
}

function show(dark: boolean) {
	switchInstantly(dark);
	document
		.querySelector('meta[name="theme-color"]')
		?.setAttribute('content', dark ? THEME_COLORS.dark : THEME_COLORS.light);
}

export class Theme {
	choice: ThemeChoice = $state('system');

	constructor() {
		if (typeof document !== 'undefined')
			this.choice = themeChoice(storedTheme.exec(document.cookie)?.[1]);
	}

	mount(): () => void {
		this.#syncDom();
		return on(window.matchMedia(SYSTEM_DARK), 'change', () => {
			this.#syncDom();
		});
	}

	#syncDom() {
		const systemDark = window.matchMedia(SYSTEM_DARK).matches;
		show(this.choice === 'dark' || (this.choice === 'system' && systemDark));
	}

	choose(choice: ThemeChoice) {
		this.choice = choice;
		document.cookie = `${THEME_COOKIE}=${choice}; Path=/; Max-Age=${String(ONE_YEAR_SECONDS)}; SameSite=Lax`;
		this.#syncDom();
	}
}

export const [getTheme, setTheme] = createContext<Theme>();
