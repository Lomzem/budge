<script lang="ts">
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as Table from '$lib/components/ui/table';
	import { formatDate } from '$lib/shared/domain/date';

	import type { RegisterController } from './register.svelte';
	import { payeeOf, type Row } from './registerRows.svelte';

	let { register, row }: { register: RegisterController; row: Row } = $props();
</script>

<Table.Cell width="select">
	<span class="-my-1.5 flex justify-center">
		<Checkbox
			look="roomy"
			data-select={row._id}
			bind:checked={
				() => register.isSelected(row._id),
				(checked: boolean) => {
					register.select([row._id], checked);
				}
			}
			disabled={register.hasLeft(row)}
			aria-label="Select {payeeOf(row)}, {formatDate(row.date)}"
		/>
	</span>
</Table.Cell>
