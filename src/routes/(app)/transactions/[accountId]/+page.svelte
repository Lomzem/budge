<script lang="ts">
	import { AccountRegisterPage } from '$lib/features/transactions';

	import type { PageProps } from './$types';

	let { params }: PageProps = $props();
</script>

<AccountRegisterPage accountId={params.accountId} />
