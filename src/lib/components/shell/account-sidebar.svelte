<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';

	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getShellQueries } from '$lib/shellQueries.svelte';
	import { getAccounts, type Account } from '$lib/accounts.svelte';
	import { getBankConnections } from '$lib/bankConnections.svelte';
	import AccountDialog from '$lib/components/accounts/account-dialog.svelte';
	import { Button } from '$lib/components/ui/button';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { formatCents } from '$lib/domain/money';
	import { formatBankChangeCount } from '$lib/domain/bankChanges';
	import { formatUnapprovedCount } from '$lib/domain/unapproved';
	import { SECTIONS, sectionCurrent } from '$lib/views';

	import BrandMark from './brand-mark.svelte';

	const accounts = getAccounts();
	const bank = getBankConnections();
	let { ready }: { ready: boolean } = $props();

	const { unapprovedCount: unapproved, bankChangeCount } = getShellQueries();
	const changes = $derived(ready ? bankChangeCount.data : undefined);
	const unapprovedCount = $derived(ready ? (unapproved.data ?? 0) : 0);
	let addOpen = $state(false);

	const total = (list: Account[]) => list.reduce((sum, account) => sum + account.balance, 0);
	const linkClass =
		'group flex min-h-9 items-center rounded-md hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current]:bg-selected-tint aria-[current]:font-medium aria-[current]:text-primary';
</script>

<a
	href={resolve('/')}
	class="flex items-center gap-2.5 px-5 pt-5 pb-4 text-lg font-bold tracking-tight"
>
	<BrandMark class="size-7" />
	Budge
</a>
<ScrollArea>
	<nav aria-label="Sections and Accounts" class="flex flex-col gap-6 px-3 pb-6">
		<ul class="flex flex-col gap-0.5">
			{#each SECTIONS as section (section.href)}
				{@const Icon = section.icon}
				<li>
					<a
						href={resolve(section.href)}
						aria-current={sectionCurrent(section, page.url.pathname)}
						class={[linkClass, 'gap-1.5 px-1.5']}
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
								{#if changes && changes.count > 0}
									<span aria-hidden="true" class="text-warning">
										{formatBankChangeCount(changes, 'short')}
									</span>
									<span class="sr-only">{formatBankChangeCount(changes)}</span>
								{/if}
								{#if unapprovedCount > 0}
									<span class="row-start-2">
										{formatUnapprovedCount(unapprovedCount)}<span class="sr-only"> Unapproved</span>
									</span>
								{/if}
							</span>
						{:else if section.href === '/bank' && bank.needingYou > 0}
							<span
								class={[
									'text-xs font-semibold tabular-nums',
									bank.broken ? 'text-destructive' : 'text-warning'
								]}
							>
								{bank.needingYou}<span class="sr-only"> need you</span>
							</span>
						{/if}
					</a>
				</li>
			{/each}
		</ul>
		{#if ready}
			<div class="flex flex-col gap-3">
				<div class="flex items-center justify-between gap-2 pl-2.5">
					<h2 class="text-xs font-semibold text-muted-foreground">Accounts</h2>
					<Button
						variant="ghost"
						size="icon-sm"
						aria-label="Add Account"
						onclick={() => (addOpen = true)}
					>
						<PlusIcon aria-hidden="true" />
					</Button>
				</div>
				{#each accounts.groups as group (group.label)}
					<section aria-labelledby="sidebar-{group.label}" class="flex flex-col gap-0.5">
						<h3
							id="sidebar-{group.label}"
							class="flex items-baseline justify-between gap-2 px-2.5 pb-1 text-xs text-muted-foreground"
						>
							{group.label}
							<span>{formatCents(total(group.accounts))}</span>
						</h3>
						<ul class="flex flex-col gap-0.5">
							{#each group.accounts as account (account._id)}
								{@const href = resolve('/(app)/transactions/[accountId]', {
									accountId: account._id
								})}
								<li>
									<a
										{href}
										aria-current={href === page.url.pathname ? 'page' : undefined}
										class={[linkClass, 'justify-between gap-3 px-2.5 py-1.5']}
									>
										<span class="truncate">{account.name}</span>
										<span
											class={[
												'shrink-0 font-normal',
												account.kind === 'cash' && account.balance < 0 && 'text-destructive'
											]}
										>
											{formatCents(account.balance)}
										</span>
									</a>
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			</div>
		{/if}
	</nav>
</ScrollArea>

{#if ready}
	<AccountDialog bind:open={addOpen} />
{/if}
