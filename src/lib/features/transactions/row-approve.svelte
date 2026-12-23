<script lang="ts">
	import { formatDate } from '$lib/shared/domain/date';

	import type { RegisterController } from './register.svelte';
	import { payeeOf, type Row } from './registerRows.svelte';

	let { register, row }: { register: RegisterController; row: Row } = $props();
</script>

<button
	type="button"
	data-approve={row._id}
	class="min-h-8 rounded-md px-2 font-medium text-primary hover:bg-accent active:bg-pressed aria-disabled:opacity-60 max-sm:min-h-11 max-sm:w-full max-sm:px-0 pointer-coarse:min-h-11"
	aria-disabled={register.isBusy(row) || register.hasLeft(row)}
	onclick={() => register.approve(row)}
	aria-label="Approve {payeeOf(row)}, {formatDate(row.date)}"
>
	Approve
</button>
