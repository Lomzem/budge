import { createContext } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';

import { THEME_COLORS, THEME_COOKIE, themeChoice, type ThemeChoice } from './domain/themeScript';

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
	readonly #systemDark = new MediaQuery('(prefers-color-scheme: dark)');
	readonly dark = $derived(
		this.choice === 'dark' || (this.choice === 'system' && this.#systemDark.current)
	);

	constructor() {
		if (typeof document !== 'undefined')
			this.choice = themeChoice(storedTheme.exec(document.cookie)?.[1]);
		$effect(() => {
			show(this.dark);
		});
	}

	choose(choice: ThemeChoice) {
		this.choice = choice;
		document.cookie = `${THEME_COOKIE}=${choice}; Path=/; Max-Age=${String(ONE_YEAR_SECONDS)}; SameSite=Lax`;
		show(this.dark);
	}
}

export const [getTheme, setTheme] = createContext<Theme>();
