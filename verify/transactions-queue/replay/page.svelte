<script lang="ts">
	import { setupConvex, useMutation } from 'convex-svelte';
	import { onMount } from 'svelte';

	import { api } from '../../../convex/_generated/api';
	import type { Id } from '../../../convex/_generated/dataModel';
	import { Accounts, setAccounts } from '../../../src/lib/features/accounts/accounts.svelte';
	import { setAvailableNow } from '../../../src/lib/features/budget/availableNow.svelte';
	import {
		setShellQueries,
		ShellQueries
	} from '../../../src/lib/features/shell/shellQueries.svelte';
	import { Composer, setComposer } from '../../../src/lib/features/transactions/composer.svelte';
	import type { TransactionEditor } from '../../../src/lib/features/transactions/transactionEditor.svelte';
	import { openDraft } from '../../../src/lib/features/transactions/transactionDraft';
	import { openRegister } from './headless-page';
	import type { OpenPage, Row } from './open-page';
	import { StandInEditor } from './standInEditor.svelte';

	interface Props {
		accountId: Id<'accounts'>;
		webSocketConstructor: typeof WebSocket;
		onopen: (page: OpenPage) => void;
	}
	const { accountId, webSocketConstructor, onopen }: Props = $props();

	function open() {
		setupConvex('https://transactions-queue.convex.cloud', {
			disabled: false,
			webSocketConstructor
		});
		setAccounts(new Accounts());
		setShellQueries(new ShellQueries());
		setAvailableNow({ of: () => undefined, uncategorizedCount: 0 });
		const composer = new Composer();
		setComposer(composer);
		const editor = new StandInEditor();
		onMount(() => composer.present(editor as unknown as TransactionEditor));
		const saveNow = useMutation(api.transactions.functions.update);
		const draftFor = (saved: Row | undefined, today: string) =>
			openDraft({ saved, defaultAccountId: accountId, accounts: [], today });
		onopen({ composer, editor, saveNow, draftFor, ...openRegister(accountId) });
	}
	open();
</script>
