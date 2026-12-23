<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';

	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getAccounts, type Account, AccountDialog } from '$lib/features/accounts';
	import { Button } from '$lib/components/ui/button';
	import { formatCents } from '$lib/shared/domain/money';

	import { sidebarLink } from './views';

	const accounts = getAccounts();
	let accountDialog: { open: () => void } | undefined = $state();

	const total = (list: Account[]) => list.reduce((sum, account) => sum + account.balance, 0);
</script>

<nav aria-label="Accounts" class="flex flex-col gap-3">
	<div class="flex items-center justify-between gap-2 pl-2.5">
		<span aria-hidden="true" class="text-xs font-semibold text-muted-foreground">Accounts</span>
		<Button
			variant="ghost"
			size="icon-sm"
			aria-label="Add Account"
			onclick={() => accountDialog?.open()}
		>
			<PlusIcon aria-hidden="true" />
		</Button>
	</div>
	{#each accounts.groups as group (group.label)}
		<section aria-label={group.label} class="flex flex-col gap-0.5">
			<div
				class="flex items-baseline justify-between gap-2 px-2.5 pb-1 text-xs text-muted-foreground"
			>
				<span aria-hidden="true">{group.label}</span>
				<span>{formatCents(total(group.accounts))}</span>
			</div>
			<ul class="flex flex-col gap-0.5">
				{#each group.accounts as account (account._id)}
					{@const href = resolve('/(app)/transactions/[accountId]', {
						accountId: account._id
					})}
					<li>
						<a
							{href}
							aria-current={href === page.url.pathname ? 'page' : undefined}
							class={[sidebarLink, 'justify-between gap-3 px-2.5 py-1.5']}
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
</nav>

<AccountDialog bind:this={accountDialog} />
