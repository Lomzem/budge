<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import { resolve } from '$app/paths';
	import { getAccounts, type Account } from '$lib/features/accounts';
	import * as Popover from '$lib/components/ui/popover';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { formatCents } from '$lib/shared/domain/money';

	let { account }: { account?: Account } = $props();
	const accounts = getAccounts();
	const title = $derived(account?.name ?? 'Transactions');
	const sum = (list: Account[]) => list.reduce((total, item) => total + item.balance, 0);
	let open = $state(false);
</script>

<h1
	class="min-w-0 text-xl font-bold tracking-tight sm:text-2xl"
	aria-label={title}
	aria-describedby={account ? 'account-kind' : undefined}
>
	<span class="hidden break-words lg:block">{title}</span>
	<span class="flex lg:hidden">
		<Popover.Root bind:open>
			<Popover.Trigger aria-label="Switch Account, {title}">
				<span class="flex min-h-11 max-w-full items-center gap-1 rounded-md active:bg-pressed">
					<span class="truncate">{title}</span>
					<ChevronDownIcon class="size-5 text-muted-foreground" aria-hidden="true" />
				</span>
			</Popover.Trigger>
			<Popover.Content collisionPadding={{ top: 8, left: 8, right: 8, bottom: 80 }}>
				<ScrollArea>
					<nav aria-label="Accounts" class="p-1">
						<a
							class="flex min-h-11 items-center justify-between gap-2 rounded-md px-2 font-bold hover:bg-accent active:bg-pressed"
							href={resolve('/transactions')}
							aria-current={!account ? 'page' : undefined}
							onclick={() => (open = false)}
						>
							All Accounts <span>{formatCents(sum(accounts.all))}</span>
						</a>
						{#each accounts.groups as group (group.label)}
							<div
								class="flex justify-between gap-2 border-t px-2 pt-2 font-bold text-muted-foreground"
							>
								{group.label}<span>{formatCents(sum(group.accounts))}</span>
							</div>
							{#each group.accounts as item (item._id)}
								<a
									class="flex min-h-11 items-center justify-between gap-2 rounded-md px-2 hover:bg-accent active:bg-pressed aria-current:bg-muted"
									href={resolve('/(app)/transactions/[accountId]', { accountId: item._id })}
									aria-current={account?._id === item._id ? 'page' : undefined}
									onclick={() => (open = false)}
								>
									<span class="min-w-0 break-words">{item.name}</span>
									<span
										class={item.kind === 'cash' && item.balance < 0
											? 'text-destructive'
											: 'text-foreground'}
									>
										{formatCents(item.balance)}
									</span>
								</a>
							{/each}
						{/each}
					</nav>
				</ScrollArea>
			</Popover.Content>
		</Popover.Root>
	</span>
</h1>
