<script lang="ts">
	import { useQuery } from 'convex-svelte';
	import { onMount, type Snippet } from 'svelte';

	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { api } from '$convex/_generated/api';
	import { Accounts, setAccounts } from '$lib/features/accounts';
	import { SignOutButton } from '$lib/features/auth';
	import { BankConnections, setBankConnections } from '$lib/features/bank';
	import {
		BudgetMonth,
		CurrentMonthAvailable,
		setAvailableNow,
		setBudgetMonth
	} from '$lib/features/budget';
	import { readCallError } from '$lib/shared/attempt';
	import { isIsoMonth } from '$lib/shared/domain/date';
	import { errorLabel } from '$lib/shared/errorLabel';
	import ReloadButton from '$lib/shared/reload-button.svelte';

	import ShellFrame from './shell-frame.svelte';
	import ShellNotice from './shell-notice.svelte';
	import { setShellQueries, ShellQueries } from './shellQueries.svelte';
	import SidebarAccounts from './sidebar-accounts.svelte';

	let {
		onadd,
		showTabBar = true,
		children
	}: { onadd: () => void; showTabBar?: boolean; children: Snippet } = $props();

	function monthTheBudgetLinkNames(url: URL) {
		const linked = url.searchParams.get('month');
		return url.pathname === resolve('/') && linked !== null && isIsoMonth(linked)
			? linked
			: undefined;
	}

	const whoami = useQuery(api.auth.functions.whoami, () => ({}));
	const accounts = new Accounts();
	setAccounts(accounts);
	const bank = new BankConnections(() => accounts.loaded);
	setBankConnections(bank);
	const budget = new BudgetMonth(monthTheBudgetLinkNames(page.url));
	setBudgetMonth(budget);
	setAvailableNow(new CurrentMonthAvailable(budget));
	const shell = new ShellQueries();
	setShellQueries(shell);

	onMount(() => bank.mount());
	onMount(() => budget.mount());

	const failure = $derived(whoami.error ?? accounts.error ?? shell.error);
	const refusal = $derived(readCallError(failure));
	const settled = $derived(
		!whoami.isLoading &&
			accounts.loaded &&
			shell.settled &&
			budget.settled &&
			(bank.loaded || bank.failed)
	);
	const counts = $derived({
		bankChanges: shell.bankChangeCount.data ?? { count: 0, complete: true },
		unapproved: shell.unapprovedCount.data ?? 0,
		bankNeedsYou: bank.needingYou,
		bankBroken: bank.broken
	});
</script>

{#snippet sidebarAccounts()}
	<SidebarAccounts />
{/snippet}

{#if failure}
	<ShellNotice>
		<p role="alert">
			{refusal === undefined ? 'Server: Unreachable' : errorLabel(refusal, 'Load')}
		</p>
		{#if refusal?.reason === 'forbidden'}
			<SignOutButton />
		{:else}
			<ReloadButton />
		{/if}
	</ShellNotice>
{:else}
	<ShellFrame
		counts={settled ? counts : undefined}
		accounts={settled ? sidebarAccounts : undefined}
		onadd={settled && accounts.all.length > 0 ? onadd : undefined}
		{showTabBar}
		children={settled ? children : undefined}
	/>
{/if}
