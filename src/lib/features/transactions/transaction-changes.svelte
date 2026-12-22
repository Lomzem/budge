<script lang="ts">
	import * as Table from '$lib/components/ui/table';
	import Facts from '$lib/shared/facts.svelte';

	import { balanceFacts, signedCents, type TransactionChange } from './transactionChanges';

	let { changes }: { changes: readonly TransactionChange[] } = $props();
</script>

<div class="flex min-w-0 flex-col gap-4">
	<Table.Root>
		<Table.Header>
			<Table.Row>
				<Table.Head>Account</Table.Head>
				<Table.Head align="end">Change</Table.Head>
				<Table.Head>Result</Table.Head>
			</Table.Row>
		</Table.Header>
		<Table.Body>
			{#each changes as change, index (index)}
				<Table.Row>
					<Table.Cell>
						<span class="break-words whitespace-normal">{change.accountName}</span>
					</Table.Cell>
					<Table.Cell align="end" numeric>{signedCents(change.amount)}</Table.Cell>
					<Table.Cell>
						<span
							class={[
								'break-words whitespace-normal',
								change.result === 'Delete' && 'text-destructive'
							]}
						>
							{change.result}
						</span>
					</Table.Cell>
				</Table.Row>
			{/each}
		</Table.Body>
	</Table.Root>
	<Facts facts={balanceFacts(changes)} />
</div>
