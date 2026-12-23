export const THEME_COOKIE = 'budge-theme';

export const THEME_COLORS = { light: '#ffffff', dark: '#0d0f13' } as const;

export const THEME_CHOICES = ['system', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export function themeChoice(cookie: string | undefined): ThemeChoice {
	return THEME_CHOICES.find((choice) => choice === cookie) ?? 'system';
}

const followSystem = `<script>{const d=matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d);document.querySelector('meta[name="theme-color"]').content=d?${JSON.stringify(THEME_COLORS.dark)}:${JSON.stringify(THEME_COLORS.light)}}</script>`;

function themeHead(choice: ThemeChoice) {
	const color = choice === 'dark' ? THEME_COLORS.dark : THEME_COLORS.light;
	const meta = `<meta name="theme-color" content="${color}" />`;
	return choice === 'system' ? meta + followSystem : meta;
}

export function renderTheme(html: string, choice: ThemeChoice) {
	return html
		.replace(
			'<html lang="en">',
			choice === 'dark' ? '<html lang="en" class="dark">' : '<html lang="en">'
		)
		.replace('%budge.themeHead%', themeHead(choice));
}
