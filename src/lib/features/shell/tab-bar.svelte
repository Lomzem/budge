<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getShellQueries } from './shellQueries.svelte';
	import { getBankConnections } from '$lib/features/bank';
	import { formatBankChangeCount } from '$lib/features/transactions/domain/bankChanges';
	import { formatUnapprovedCount } from '$lib/features/transactions/domain/unapproved';
	import { SECTIONS, sectionCurrent } from './views';

	const bank = getBankConnections();
	let { ready }: { ready: boolean } = $props();

	const { unapprovedCount: unapproved, bankChangeCount } = getShellQueries();
	const changes = $derived(ready ? bankChangeCount.data : undefined);
	const unapprovedCount = $derived(ready ? (unapproved.data ?? 0) : 0);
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

<nav
	aria-label="Sections"
	class="fixed inset-x-0 bottom-0 z-40 border-t bg-sidebar pb-safe text-sidebar-foreground lg:hidden"
>
	<ul class="mx-auto grid max-w-lg grid-cols-4">
		{#each SECTIONS as section (section.href)}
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
						{#if section.href === '/transactions' && changes && changes.count > 0}
							<span
								aria-hidden="true"
								class="absolute right-1/2 left-0 mr-3 text-center text-xs font-semibold text-warning tabular-nums"
							>
								{changes.count > 99 ? '99+' : changes.count}
							</span>
							<span class="sr-only">{formatBankChangeCount(changes)}</span>
						{/if}
						{#if section.href === '/transactions' && unapprovedCount > 0}
							{@render navCount(
								unapprovedCount,
								formatUnapprovedCount(unapprovedCount),
								'Unapproved'
							)}
						{:else if section.href === '/bank' && bank.needingYou > 0}
							{@render navCount(
								bank.needingYou,
								String(bank.needingYou),
								'need you',
								bank.broken ? 'text-destructive' : 'text-warning'
							)}
						{/if}
					</span>
				</a>
			</li>
		{/each}
	</ul>
</nav>
