<script lang="ts">
	import CutoverDate from '$lib/components/settings/cutover-date.svelte';
	import ExportButtons from '$lib/components/settings/export-buttons.svelte';
	import SignOutButton from '$lib/components/shell/sign-out-button.svelte';
	import { Label } from '$lib/components/ui/label';
	import * as RadioGroup from '$lib/components/ui/radio-group';
	import { getTheme } from '$lib/theme.svelte';
	import { THEME_CHOICES, type ThemeChoice } from '$lib/themeScript';

	const theme = getTheme();

	const themeLabels: Record<ThemeChoice, string> = {
		system: 'Match this device',
		light: 'Light',
		dark: 'Dark'
	};
</script>

<svelte:head>
	<title>Settings · Budge</title>
</svelte:head>

<div class="flex max-w-2xl flex-col gap-6">
	<h1 class="text-2xl font-bold tracking-tight">Settings</h1>
	<div class="flex flex-col divide-y rounded-lg border bg-card">
		<div class="p-5 sm:p-6">
			<CutoverDate />
		</div>
		<section aria-labelledby="theme-heading" class="flex flex-col gap-3 p-5 sm:p-6">
			<h2 id="theme-heading" class="text-lg font-bold">Theme</h2>
			<RadioGroup.Root
				aria-labelledby="theme-heading"
				value={theme.choice}
				onValueChange={(value) => {
					const choice = THEME_CHOICES.find((c) => c === value);
					if (choice) theme.choose(choice);
				}}
			>
				{#each THEME_CHOICES as choice (choice)}
					<Label for="theme-{choice}">
						<RadioGroup.Item value={choice} id="theme-{choice}" />
						<span class="flex min-h-11 flex-1 cursor-pointer items-center">
							{themeLabels[choice]}
						</span>
					</Label>
				{/each}
			</RadioGroup.Root>
		</section>
		<section aria-labelledby="export-heading" class="flex flex-col gap-3 p-5 sm:p-6">
			<h2 id="export-heading" class="text-lg font-bold">Export</h2>
			<ExportButtons />
		</section>
		<div class="p-5 sm:p-6">
			<SignOutButton />
		</div>
	</div>
</div>
