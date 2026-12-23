import CoinsIcon from '@lucide/svelte/icons/coins';
import LandmarkIcon from '@lucide/svelte/icons/landmark';
import ReceiptIcon from '@lucide/svelte/icons/receipt';
import SettingsIcon from '@lucide/svelte/icons/settings';

export const SECTIONS = [
	{ href: '/', label: 'Budget', icon: CoinsIcon },
	{ href: '/transactions', label: 'Transactions', icon: ReceiptIcon },
	{ href: '/bank', label: 'Bank', icon: LandmarkIcon },
	{ href: '/settings', label: 'Settings', icon: SettingsIcon }
] as const;

export interface SectionCounts {
	readonly bankChanges: { readonly count: number; readonly complete: boolean };
	readonly unapproved: number;
	readonly bankNeedsYou: number;
	readonly bankBroken: boolean;
}

export const sidebarLink =
	'group flex min-h-9 items-center rounded-md hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current]:bg-selected-tint aria-[current]:font-medium aria-[current]:text-primary';

export type Section = (typeof SECTIONS)[number];

export function sectionOf(pathname: string): Section | undefined {
	return SECTIONS.find((section) =>
		section.href === '/'
			? pathname === '/'
			: pathname === section.href || pathname.startsWith(`${section.href}/`)
	);
}

export function sectionCurrent(section: Section, pathname: string): 'page' | 'true' | undefined {
	if (sectionOf(pathname)?.href !== section.href) return undefined;
	return section.href === pathname ? 'page' : 'true';
}
