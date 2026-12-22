import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

import { expect, type Download } from '@playwright/test';

import { withCleanup } from '../../scripts/local/cleanup';
import type { Journey } from './journey';

const csvSamples = {
	accounts: ['name', 'Checking'],
	agentProposals: null,
	assignments: ['amount', '145000'],
	bankConnections: ['name', 'Sample Bank (Sandbox)'],
	categories: ['name', 'Rent'],
	categoryGroups: ['name', 'Bills'],
	connectionAccounts: null,
	cutoverMoveHistory: null,
	cutoverMoves: null,
	imports: ['bankText', 'SAMPLE BOOKSHOP 0193'],
	payeeRenames: null,
	payees: ['name', 'Sample Landlord'],
	settings: ['cutoverDate', /\d{4}-\d{2}-01/],
	transactionSplits: ['memo', 'Pantry restock'],
	transactions: ['amount', '-145000']
} as const;

const tablesABackupRestores = Object.keys(csvSamples).sort();
const downloadsChromiumAllowsInABurst = 10;

function checkArchive(archive: string, date: string) {
	const unzip = (...args: string[]) => execFileSync('unzip', args, { encoding: 'utf8' });
	const filename = (table: string) => `budge-${date}-${table}.csv`;
	expect(unzip('-Z1', archive).trimEnd().split('\n').sort()).toEqual(
		tablesABackupRestores.map(filename)
	);
	for (const [table, sample] of Object.entries(csvSamples)) {
		const csv = unzip('-p', archive, filename(table));
		if (sample === null) {
			expect(csv, table).toBe('');
			continue;
		}
		const [header, ...rows] = csv.split('\r\n');
		expect(header?.split(','), table).toContain(sample[0]);
		expect(rows.join('\r\n'), table).toMatch(sample[1]);
		if (table === 'bankConnections') expect(csv).not.toMatch(/provider|encryptedToken/);
	}
}

export const exportJourneys = {
	files: {
		title: 'exports every table as JSON and one CSV ZIP past Chromium’s ten-file burst limit',
		fixture: 'budget-with-accounts',
		run: async (page, { step, keepAsEvidence }) => {
			const section = page.getByRole('region', { name: 'Export' });
			const download = async (format: 'JSON' | 'CSV') => {
				const started = page.waitForEvent('download');
				await section.getByRole('button', { name: `Download ${format}` }).click();
				const file = await started;
				await expect(section.getByRole('status')).toHaveText('Download started');
				return file;
			};

			await step('open Export on Settings', async () => {
				await page.goto('/settings');
				await expect(section).toBeVisible();
			});

			const date = await step(
				'Download JSON saves every table but the rebuildable caches and provider secrets',
				async () => {
					const json = await download('JSON');
					const date = /^budge-(\d{4}-\d{2}-\d{2})\.json$/.exec(json.suggestedFilename())?.[1];
					if (date === undefined) throw new Error('The JSON file name has no date.');
					const exported = JSON.parse(await readFile(await keepAsEvidence(json), 'utf8')) as Record<
						string,
						Record<string, unknown>[]
					>;
					expect(Object.keys(exported).sort()).toEqual(tablesABackupRestores);
					expect(exported.accounts?.map((account) => account.name)).toContain('Checking');
					expect(exported.bankConnections?.length).toBeGreaterThan(0);
					for (const connection of exported.bankConnections ?? []) {
						expect(connection).not.toHaveProperty('provider');
					}
					return date;
				}
			);

			await step('Download CSV saves one ZIP with a CSV for every table', async () => {
				expect(tablesABackupRestores.length).toBeGreaterThan(downloadsChromiumAllowsInABurst);
				const filenames: string[] = [];
				const record = (file: Download) => filenames.push(file.suggestedFilename());
				page.on('download', record);
				await withCleanup(
					async () => {
						const zip = await download('CSV');
						const archive = await keepAsEvidence(zip);
						expect(filenames).toEqual([`budge-${date}.zip`]);
						checkArchive(archive, date);
					},
					() => {
						page.off('download', record);
					}
				);
			});
		}
	}
} satisfies Record<string, Journey>;
