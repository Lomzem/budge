<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getShellQueries } from '$lib/shellQueries.svelte';
	import { getBankConnections } from '$lib/bankConnections.svelte';
	import { formatUnapprovedCount } from '$lib/domain/unapproved';
	import { SECTIONS, sectionOf } from '$lib/views';

	const bank = getBankConnections();
	let { ready }: { ready: boolean } = $props();

	const unapproved = getShellQueries().unapprovedCount;
	const unapprovedCount = $derived(ready ? (unapproved.data ?? 0) : 0);
	const current = $derived(sectionOf(page.url.pathname));

	function currentness(href: string): 'page' | 'true' | undefined {
		if (current?.href !== href) return undefined;
		return href === page.url.pathname ? 'page' : 'true';
	}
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
					aria-current={currentness(section.href)}
					class="group flex h-16 flex-col items-center justify-center gap-1 text-xs text-muted-foreground aria-[current]:text-sidebar-accent-foreground"
				>
					<span class="grid text-center">
						<span aria-hidden="true" class="invisible col-start-1 row-start-1 font-bold">
							{section.label}
						</span>
						<span
							class="col-start-1 row-start-1 group-aria-[current]:font-bold group-aria-[current]:underline group-aria-[current]:underline-offset-4"
						>
							{section.label}
						</span>
					</span>
					<span class="relative order-first flex h-7 w-full items-center justify-center">
						<Icon aria-hidden="true" class="size-5" />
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
