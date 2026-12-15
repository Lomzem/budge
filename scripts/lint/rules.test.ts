import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { lint } from './rules/svelte.mjs';
import { cases } from './cases';

const dialog = "import {attempt} from '$lib/attempt';";
const script = (body: string) => `<script lang="ts">${body}</script>`;
const raw = "ctx.db.insert('imports',row)";
const repeat = "import {replaceState} from '$app/navigation'";
for (const file of [
	'categories/rename-dialog',
	'accounts/starting-balance-step',
	'shell/bank-connections',
	'shell/held-accounts'
]) {
	cases.push(['dialog-attempt', 'src/lib/components/' + file + '.svelte', script(dialog), 1]);
}
for (const name of ['test', 'expect'])
	for (const ext of ['test', 'spec']) {
		cases.push(
			['e2e-imports', `e2e/${name}.${ext}.ts`, `import {${name}} from '@playwright/test'`, 1],
			['e2e-imports', `e2e/fixture-${name}.${ext}.ts`, `import {${name}} from './test'`, 0]
		);
	}
for (const file of ['lib/transactions', 'lib/monthlyTotals', 'migrations', 'seed'])
	cases.push(['owned-writes', 'convex/' + file + '.ts', raw, 0]);
for (const table of ['transactions', 'transactionSplits', 'imports', 'monthlyTotals']) {
	for (const folder of ['convex', 'convex/lib'])
		cases.push([
			'owned-writes',
			folder + '/' + table + '-write.ts',
			`ctx.db.patch('${table}',id,{})`,
			1
		]);
}
cases.push(
	['dialog-attempt', 'src/lib/components/budget/assigned-input.svelte', script(dialog), 0],
	['keep-in-url', 'src/routes/+page.svelte', script(repeat), 1],
	['keep-in-url', 'src/rename-dialog.svelte', script(repeat), 1],
	[
		'keep-in-url',
		'src/transaction-table.svelte',
		script(repeat.replace('replaceState', 'pushState')),
		1
	],
	['keep-in-url', 'src/navigate.svelte', script(repeat.replace('replaceState', 'goto')), 0],
	[
		'e2e-imports',
		'e2e/journeys/bad.ts',
		"import {test} from '@playwright/test'; import {test as t} from '../test'; page.reload()",
		3
	],
	[
		'e2e-imports',
		'e2e/journeys/ok.ts',
		"import {expect,type Page} from '@playwright/test'; reloadOnceSaved(page)",
		0
	],
	[
		'derived-imports',
		'convex/unauthorized.ts',
		"import {refreshDerivedFields} from './lib/transactions';import {countTransaction,countTransactions,rebuildTotals} from './lib/monthlyTotals';import {countTransaction as update} from './lib/monthlyTotals.ts';",
		3
	],
	[
		'derived-imports',
		'convex/lib/allowed.ts',
		"import {insertTransaction} from './transactions'",
		0
	],
	[
		'no-ui-prose',
		'src/empty.ts',
		"const t='No transactions waiting yet'; const status='0 matches';",
		1
	],
	['no-ui-prose', 'src/empty.svelte', script("const t='No Transactions yet.'"), 1],
	[
		'domain',
		'src/lib/domain/isolated.ts',
		"import 'svelte'; import 'convex/server'; import '$app/paths';window.open()",
		4
	],
	['domain', 'src/lib/domain/pure.ts', 'const f=(window:string)=>window', 0],
	['result-errors', 'src/fail.ts', 'try { throw Error() }catch{}', 2],
	['result-errors', 'convex/errors.ts', "throw publicError('FORBIDDEN')", 0],
	['result-errors', 'convex/fail.ts', 'throw Error()', 1],
	['no-old-registered-function-syntax', 'convex/query.ts', 'export const all=query(ctx=>1)', 1],
	['require-args-validator', 'convex/args.ts', 'export const save=mutation({handler:saveIt})', 1],
	[
		'require-args-validator',
		'convex/valid.ts',
		'export const save=action({args:{},handler:saveIt})',
		0
	],
	[
		'explicit-table-ids',
		'convex/ids.ts',
		"ctx.db.get(id); ctx.db.patch(id,{}); ctx.db.replace(id,{});ctx.db.delete(id);ctx.db.get('accounts',id); cache.get(id)",
		4
	],
	[
		'no-filter-in-query',
		'convex/filter.ts',
		"const q=ctx.db.query('data').withIndex('x'); q.order('asc').filter(fn); [1].filter(Boolean)",
		1
	],
	[
		'no-top-of-hour-crons',
		'convex/crons.ts',
		"crons.daily('x',{minuteUTC:0}); crons.cron('x','10,0 * * * *'); crons.hourly('x',{minuteUTC:12})",
		2
	],
	[
		'no-process-env',
		'convex/env.ts',
		'function f(process){return process.env}; process.env.SECRET',
		1
	],
	[
		'no-duplicate-indexes',
		'convex/schema.ts',
		"import {defineTable} from 'convex/server'; import './cycle'; defineTable({}).index('a',['a']).index('b',['a','b']).index('c',['c']);",
		1
	],
	[
		'no-schema-import-cycle',
		'convex/cycle.ts',
		"import schema from './schema'; const id=schema.id('t');function later(){return schema.id('t')}",
		1
	],
	[
		'no-schema-import-cycle',
		'convex/safe.ts',
		"import schema from './schema'; const id=schema.id('t')",
		0
	]
);

const isTemplate = ([id, path, code]: [string, string, string, number]) =>
	path.endsWith('.svelte') &&
	!['shell-queries', 'dialog-attempt', 'keep-in-url'].includes(id) &&
	!(['banned-copy', 'no-ui-prose'].includes(id) && code.startsWith('<script'));
test.each(cases.filter(isTemplate))('%s in %s', (id, file, code, count) => {
	const reports = lint(file, code).filter((d) => d.rule === 'local/' + id);
	expect(reports, code).toHaveLength(count);
});

test('the project configuration applies each script rule at its boundary', () => {
	const cwd = mkdtempSync(join(tmpdir(), 'budge-oxlint-'));
	try {
		mkdirSync(join(cwd, 'scripts'));
		symlinkSync(resolve('scripts/lint'), join(cwd, 'scripts/lint'));
		symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
		copyFileSync('oxlint.config.ts', join(cwd, 'oxlint.config.ts'));
		mkdirSync(join(cwd, 'src/lib'), { recursive: true });
		const fixtures = cases.filter((row) => !isTemplate(row));
		const sources = new Map<string, string>();
		const checks = fixtures.map(([rule, path, code, count]) => {
			const prior = sources.get(path) ?? '';
			sources.set(path, prior + code + '\n');
			const first = prior.split('\n').length;
			return { rule, path, code, count, first, last: first + code.split('\n').length - 1 };
		});
		for (const [path, code] of sources) {
			mkdirSync(dirname(join(cwd, path)), { recursive: true });
			writeFileSync(join(cwd, path), code);
		}
		copyFileSync('src/lib/shellQueries.svelte.ts', join(cwd, 'src/lib/shellQueries.svelte.ts'));
		const result = spawnSync(
			resolve('node_modules/.bin/oxlint'),
			['--format', 'json', 'src', 'convex', 'e2e'],
			{ cwd, encoding: 'utf8' }
		);
		expect(result.status, result.stderr).toBe(1);
		const { diagnostics } = JSON.parse(result.stdout) as {
			diagnostics: { filename: string; code: string; labels: { span: { line: number } }[] }[];
		};
		expect(diagnostics.filter((d) => !d.code)).toEqual([]);
		for (const { rule, path, code, count, first, last } of checks) {
			const reports = diagnostics.filter((d) => {
				const line = d.labels[0]?.span.line ?? 0;
				return d.filename === path && d.code === `local(${rule})` && line >= first && line <= last;
			});
			expect.soft(reports, path + ' ' + rule + ' ' + code).toHaveLength(count);
		}
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
