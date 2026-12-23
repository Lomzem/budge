<script lang="ts">
	import { onMount } from 'svelte';

	import { getComposer } from './composer.svelte';
	import TransactionDialog from './transaction-dialog.svelte';
	import { TransactionEditor } from './transactionEditor.svelte';

	const composer = getComposer();
	const editor = new TransactionEditor(composer.editorHost);

	onMount(() => composer.present(editor));
</script>

<TransactionDialog {editor} returnFocus={composer.returnFocus} />
