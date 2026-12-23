<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';

	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button';
	import { formatBankChangeCount } from '$lib/features/transactions/domain/bankChanges';
	import { formatUnapprovedCount } from '$lib/features/transactions/domain/unapproved';
	import { SECTIONS, sectionCurrent, type Section, type SectionCounts } from './views';

	let { counts, onadd }: { counts?: SectionCounts | undefined; onadd?: (() => void) | undefined } =
		$props();

	const BEFORE_ADD = 2;
</script>

{#snippet navCount(count: number, formatted: string, label: string, tone = '')}
	<span
		aria-hidden="true"
		class={['absolute right-0 left-1/2 ml-3 text-center text-xs font-semibold tabular-nums', tone]}
	>
		<span class="sm:hidden">{count > 99 ? '99+' : formatted}</span>
		<span class="hidden sm:inline">{formatted}</span>
	</span>
	<span class="sr-only">{formatted} {label}</span>
{/snippet}

{#snippet tab(section: Section)}
	{@const Icon = section.icon}
	<li>
		<a
			href={resolve(section.href)}
			aria-current={sectionCurrent(section, page.url.pathname)}
			class="group flex h-16 flex-col items-center justify-center gap-1 text-xs text-muted-foreground aria-[current]:text-primary"
		>
			<span class="grid text-center">
				<span aria-hidden="true" class="invisible col-start-1 row-start-1 font-semibold">
					{section.label}
				</span>
				<span
					class="col-start-1 row-start-1 group-aria-[current]:font-semibold group-aria-[current]:underline group-aria-[current]:underline-offset-4"
				>
					{section.label}
				</span>
			</span>
			<span class="relative order-first flex h-7 w-full items-center justify-center">
				<Icon aria-hidden="true" class="size-5" />
				{#if section.href === '/transactions' && counts && counts.bankChanges.count > 0}
					<span
						aria-hidden="true"
						class="absolute right-1/2 left-0 mr-3 text-center text-xs font-semibold text-warning tabular-nums"
					>
						{counts.bankChanges.count > 99 ? '99+' : counts.bankChanges.count}
					</span>
					<span class="sr-only">{formatBankChangeCount(counts.bankChanges)}</span>
				{/if}
				{#if section.href === '/transactions' && counts && counts.unapproved > 0}
					{@render navCount(
						counts.unapproved,
						formatUnapprovedCount(counts.unapproved),
						'Unapproved'
					)}
				{:else if section.href === '/bank' && counts && counts.bankNeedsYou > 0}
					{@render navCount(
						counts.bankNeedsYou,
						String(counts.bankNeedsYou),
						'to review',
						counts.bankBroken ? 'text-destructive' : 'text-warning'
					)}
				{/if}
			</span>
		</a>
	</li>
{/snippet}

<nav
	aria-label="Sections"
	class="fixed inset-x-0 bottom-0 z-40 border-t bg-sidebar pb-safe text-sidebar-foreground lg:hidden"
>
	<ul class="mx-auto grid max-w-lg grid-cols-tab-bar">
		{#each SECTIONS.slice(0, BEFORE_ADD) as section (section.href)}
			{@render tab(section)}
		{/each}
		<li class="flex items-center justify-center">
			<Button
				size="icon-lg"
				aria-label="Add Transaction"
				data-add-transaction
				disabled={onadd === undefined}
				onclick={onadd}
			>
				<PlusIcon aria-hidden="true" />
			</Button>
		</li>
		{#each SECTIONS.slice(BEFORE_ADD) as section (section.href)}
			{@render tab(section)}
		{/each}
	</ul>
</nav>
