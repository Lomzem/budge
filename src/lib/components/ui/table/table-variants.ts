import { type VariantProps, tv } from 'tailwind-variants';

export const tableColumnVariants = tv({
	variants: {
		align: { start: '', center: 'text-center', end: 'text-right' },
		width: {
			auto: '',
			fit: 'w-0',
			fill: 'w-full max-w-0',
			action: 'w-34',
			check: 'w-16 sm:w-20',
			select: 'w-12 px-0 sm:w-14 sm:px-1',
			trailing: 'w-17 px-0 sm:px-0',
			amount: 'w-28 sm:w-32',
			assigned: 'w-30 sm:w-32',
			date: 'w-32',
			name: 'w-44',
			note: 'w-48'
		},
		showFrom: {
			always: '',
			md: 'hidden @md:table-cell',
			lg: 'hidden @lg:table-cell',
			xl: 'hidden @xl:table-cell',
			'2xl': 'hidden @2xl:table-cell',
			'4xl': 'hidden @4xl:table-cell',
			'5xl': 'hidden @5xl:table-cell',
			'6xl': 'hidden @6xl:table-cell',
			'8xl': 'hidden @8xl:table-cell',
			'screen-xs': 'hidden xs:table-cell',
			'screen-sm': 'hidden sm:table-cell'
		},
		hideFrom: { never: '', md: '@md:hidden', lg: '@lg:hidden' },
		numeric: { true: 'tabular-nums', false: '' }
	},
	defaultVariants: {
		align: 'start',
		width: 'auto',
		showFrom: 'always',
		hideFrom: 'never',
		numeric: false
	}
});

export type TableColumnVariants = VariantProps<typeof tableColumnVariants>;
