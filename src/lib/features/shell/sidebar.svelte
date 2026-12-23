<script lang="ts">
	import type { Snippet } from 'svelte';

	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { formatBankChangeCount } from '$lib/features/transactions/domain/bankChanges';
	import { formatUnapprovedCount } from '$lib/features/transactions/domain/unapproved';
	import BrandMark from '$lib/shared/brand-mark.svelte';

	import { SECTIONS, sectionCurrent, sidebarLink, type SectionCounts } from './views';

	let { counts, accounts }: { counts?: SectionCounts | undefined; accounts?: Snippet | undefined } =
		$props();
</script>

<a
	href={resolve('/')}
	class="flex items-center gap-2.5 px-5 pt-5 pb-4 text-lg font-bold tracking-tight"
>
	<BrandMark class="size-7" />
	Budge
</a>
<ScrollArea>
	<div class="flex flex-col gap-6 px-3 pb-6">
		<nav aria-label="Sections">
			<ul class="flex flex-col gap-0.5">
				{#each SECTIONS as section (section.href)}
					{@const Icon = section.icon}
					<li>
						<a
							href={resolve(section.href)}
							aria-current={sectionCurrent(section, page.url.pathname)}
							class={[sidebarLink, 'gap-1.5 px-1.5']}
						>
							<Icon
								aria-hidden="true"
								class="size-5 shrink-0 text-muted-foreground group-aria-[current]:text-primary"
							/>
							<span class="flex-1">{section.label}</span>
							{#if section.href === '/transactions'}
								<span
									class="grid h-8 flex-1 grid-rows-2 justify-items-end text-xs/4 font-semibold tabular-nums"
								>
									{#if counts && counts.bankChanges.count > 0}
										<span aria-hidden="true" class="text-warning">
											{formatBankChangeCount(counts.bankChanges, 'short')}
										</span>
										<span class="sr-only">{formatBankChangeCount(counts.bankChanges)}</span>
									{/if}
									{#if counts && counts.unapproved > 0}
										<span class="row-start-2">
											{formatUnapprovedCount(counts.unapproved)}<span class="sr-only">
												Unapproved
											</span>
										</span>
									{/if}
								</span>
							{:else if section.href === '/bank' && counts && counts.bankNeedsYou > 0}
								<span
									class={[
										'text-xs font-semibold tabular-nums',
										counts.bankBroken ? 'text-destructive' : 'text-warning'
									]}
								>
									{counts.bankNeedsYou}<span class="sr-only"> to review</span>
								</span>
							{/if}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
		{@render accounts?.()}
	</div>
</ScrollArea>
