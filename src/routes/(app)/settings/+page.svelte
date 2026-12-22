<script lang="ts">
	import { CutoverDate } from '$lib/features/cutover';
	import { ExportButtons } from '$lib/features/export';
	import { SignOutButton } from '$lib/features/auth';
	import { Label } from '$lib/components/ui/label';
	import * as RadioGroup from '$lib/components/ui/radio-group';
	import { getTheme } from '$lib/features/theme';
	import { THEME_CHOICES, type ThemeChoice } from '$lib/features/theme/domain/themeScript';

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
		<div class="p-5 sm:p-6">
			<fieldset class="min-w-0">
				<legend id="theme-legend" class="mb-3 text-lg font-bold">Theme</legend>
				<RadioGroup.Root
					aria-labelledby="theme-legend"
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
			</fieldset>
		</div>
		<div class="p-5 sm:p-6">
			<fieldset class="min-w-0">
				<legend class="mb-3 text-lg font-bold">Export</legend>
				<ExportButtons />
			</fieldset>
		</div>
		<div class="p-5 sm:p-6">
			<SignOutButton />
		</div>
	</div>
</div>
