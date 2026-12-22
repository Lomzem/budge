import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, expect, onTestFinished, test, vi } from 'vitest';

import { downloadCsv } from './export';

test('one CSV download opens as a ZIP with every table, including empty tables', async () => {
	const downloads: { name: string; response: Promise<Response> }[] = [];
	vi.stubGlobal('document', {
		createElement: () => ({
			href: '',
			download: '',
			click() {
				downloads.push({ name: this.download, response: fetch(this.href) });
			}
		})
	});
	onTestFinished(() => {
		vi.unstubAllGlobals();
	});

	downloadCsv(
		{
			accounts: [{ name: 'Café, "North"' }],
			payees: [],
			transactions: [{ amount: -123, memo: '=1+1' }]
		},
		'2026-08-02'
	);

	expect(downloads.map(({ name }) => name)).toEqual(['budge-2026-08-02.zip']);
	const response = await downloads[0]?.response;
	assert.isDefined(response);
	expect(response.headers.get('content-type')).toBe('application/zip');
	const directory = mkdtempSync(join(tmpdir(), 'budge-export-'));
	onTestFinished(() => {
		rmSync(directory, { recursive: true, force: true });
	});
	const archive = join(directory, 'export.zip');
	writeFileSync(archive, new Uint8Array(await response.arrayBuffer()));
	const unzip = (...args: string[]) => execFileSync('unzip', args, { encoding: 'utf8' });
	expect(unzip('-Z1', archive).trim().split('\n').sort()).toEqual([
		'budge-2026-08-02-accounts.csv',
		'budge-2026-08-02-payees.csv',
		'budge-2026-08-02-transactions.csv'
	]);
	expect(unzip('-p', archive, '*-accounts.csv')).toBe('name\r\n"Café, ""North"""\r\n');
	expect(unzip('-p', archive, '*-payees.csv')).toBe('');
	expect(unzip('-p', archive, '*-transactions.csv')).toBe("amount,memo\r\n-123,'=1+1\r\n");
});
