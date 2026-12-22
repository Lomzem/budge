<script lang="ts">
	import { setupConvex } from 'convex-svelte';
	import { onMount } from 'svelte';

	import { BudgetMonth } from '../../../src/lib/features/budget/budget.svelte';
	import type { OpenBudget } from './open-budget';

	interface Props {
		month: string;
		webSocketConstructor: typeof WebSocket;
		onopen: (budget: OpenBudget) => void;
	}
	const { month, webSocketConstructor, onopen }: Props = $props();

	function open() {
		setupConvex('https://budget-queue.convex.cloud', { disabled: false, webSocketConstructor });
		const budget = new BudgetMonth(month);
		onMount(() => budget.mount());
		onopen(budget);
	}
	open();
</script>
