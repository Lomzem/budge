import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { lint } from './rules/svelte.mjs';
import { cases } from './cases';

const dialog = "import {attempt} from '$lib/shared/attempt';";
const script = (body: string) => `<script lang="ts">${body}</script>`;
const raw = "ctx.db.insert('imports',row)";
const nestedCallbacks = (depth: number) => 'run(() => '.repeat(depth) + '1' + ')'.repeat(depth);
const repeat = "import {replaceState} from '$app/navigation'";
for (const file of [
	'features/categories/rename-dialog',
	'features/accounts/starting-balance-step',
	'features/shell/bank-connections',
	'features/shell/held-accounts',
	'shared/confirm-dialog'
]) {
	cases.push(['dialog-attempt', 'src/lib/' + file + '.svelte', script(dialog), 1]);
}
for (const name of ['test', 'expect'])
	for (const ext of ['test', 'spec']) {
		cases.push(
			['e2e-imports', `e2e/${name}.${ext}.ts`, `import {${name}} from '@playwright/test'`, 1],
			['e2e-imports', `e2e/fixture-${name}.${ext}.ts`, `import {${name}} from './test'`, 0]
		);
	}
for (const file of [
	'transactions/ledger',
	'transactions/totals',
	'maintenance/migrations',
	'maintenance/seed'
])
	cases.push(['owned-writes', 'convex/' + file + '.ts', raw, 0]);
for (const file of ['budget/model', 'maintenance/migrations', 'maintenance/seed'])
	cases.push(['owned-writes', 'convex/' + file + '.ts', "ctx.db.insert('assignments',row)", 0]);
cases.push(
	['owned-writes', 'convex/budget/model.ts', raw, 1],
	['owned-writes', 'convex/transactions/ledger.ts', "ctx.db.patch('assignments',id,{})", 1]
);
for (const table of [
	'transactions',
	'transactionSplits',
	'imports',
	'monthlyTotals',
	'assignments'
]) {
	for (const folder of ['convex', 'convex/transactions', 'convex/budget'])
		cases.push([
			'owned-writes',
			folder + '/' + table + '-write.ts',
			`ctx.db.patch('${table}',id,{})`,
			1
		]);
}
cases.push(
	['dialog-attempt', 'src/lib/features/budget/assigned-input.svelte', script(dialog), 0],
	[
		'dialog-attempt',
		'src/lib/features/budget/relative-dialog.svelte',
		script("import {attempt} from '../../shared/attempt';"),
		1
	],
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
		"import {lineCounted} from './transactions/totals';import {countTransaction,countTransactions,rebuildTotals} from './transactions/totals';import {countTransaction as update} from './transactions/totals.ts';",
		3
	],
	[
		'derived-imports',
		'convex/transactions/unauthorized.ts',
		"import {lineCounted} from './totals';import * as totals from './totals';export {rebuildTotals} from './totals';",
		3
	],
	[
		'derived-imports',
		'convex/transactions/allowed.ts',
		"import {insertTransaction} from './ledger';import {accountBalances} from './totals'",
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
		'src/lib/features/budget/domain/isolated.ts',
		"import 'svelte'; import 'convex/server'; import '$app/paths';window.open()",
		4
	],
	[
		'domain',
		'src/lib/shared/domain/isolated.ts',
		"import 'svelte'; import 'convex/server'; import '$app/paths';window.open()",
		4
	],
	['domain', 'src/lib/shared/domain/pure.ts', 'const f=(window:string)=>window', 0],
	['domain', 'src/lib/features/budget/controller.ts', "import 'svelte';window.open()", 0],
	...[
		"import Card from '$lib/features/bank/connection-card.svelte';",
		"import Card from '../bank/connection-card.svelte';",
		"import type {Feed} from '$lib/features/bank/bankConnections.svelte';",
		"export {labelOf} from '$lib/features/bank/held';",
		"export * from '../bank/held';",
		"const held = import('$lib/features/bank/held');"
	].map((code, at): (typeof cases)[number] => [
		'feature-boundaries',
		`src/lib/features/accounts/reaches-inside-${String(at)}.ts`,
		code,
		1
	]),
	...[
		"import {labelOf} from '$lib/features/bank';",
		"import {labelOf} from '../bank/index';",
		"import {formatAgo} from '$lib/features/bank/domain/freshness';",
		"import {attempt} from '$lib/shared/attempt';",
		"import {Button} from '$lib/components/ui/button';",
		"import Dialog from './account-dialog.svelte';"
	].map((code, at): (typeof cases)[number] => [
		'feature-boundaries',
		`src/lib/features/accounts/uses-doors-${String(at)}.ts`,
		code,
		0
	]),
	[
		'feature-boundaries',
		'src/routes/bad.svelte',
		script("import Card from '$lib/features/bank/connection-card.svelte'"),
		1
	],
	[
		'feature-boundaries',
		'src/lib/shared/upward.ts',
		"import {getAccounts} from '$lib/features/accounts';import {formatAgo} from '../features/bank/domain/freshness';",
		1
	],
	[
		'feature-boundaries',
		'src/lib/features/budget/domain/impure.ts',
		"import {attempt} from '../../../shared/attempt';import {status} from '../status';import {monthOf} from '../../../shared/domain/date';",
		2
	],
	...['convex/doors.ts', 'scripts/doors.ts', 'e2e/doors.ts'].flatMap((path): typeof cases => [
		['feature-boundaries', path, "import {Theme} from '../src/lib/features/theme';", 1],
		['feature-boundaries', path, "import {attempt} from '../src/lib/shared/attempt';", 1],
		[
			'feature-boundaries',
			path,
			"import {computeBudget} from '../src/lib/features/budget/domain/budget';",
			0
		]
	]),
	...[
		'$effect(()=>{save()})',
		'$effect.pre(()=>{save()})',
		'const stop=$effect.root(()=>{save()})',
		'const tracked=$effect.tracking()',
		"$effect['pre'](()=>{save()})",
		'const watch=$effect;watch(()=>{save()})',
		'const {pre}=$effect;pre(()=>{save()})',
		'const runes={$effect}',
		"const {run}=await import('svelte/legacy')",
		'void import(`svelte/legacy`).then(({run})=>run(save))'
	].flatMap((code): typeof cases => [
		['no-svelte-effect', 'src/lib/shared/effects.svelte.ts', code, 1],
		['no-svelte-effect', 'src/script-effect.svelte', script(code), 1]
	]),
	[
		'no-svelte-effect',
		'src/lib/shared/effects.svelte.ts',
		"const named={$effect:1};named.$effect;const total=$derived(1);say('$effect');void import('svelte');void import(name)",
		0
	],
	[
		'no-svelte-effect',
		'src/template-effect.svelte',
		'<button onclick={()=>$effect(()=>{save()})}>Save</button>',
		1
	],
	[
		'no-svelte-effect',
		'src/template-effect.svelte',
		'<div {@attach ()=>$effect.pre(()=>{save()})}></div>',
		1
	],
	[
		'no-restricted-imports',
		'src/lib/shared/legacy.svelte.ts',
		"import {run} from 'svelte/legacy'",
		1
	],
	[
		'no-restricted-imports',
		'src/lib/shared/legacy.svelte.ts',
		"import {run as watch} from 'svelte/legacy'",
		1
	],
	[
		'no-restricted-imports',
		'src/lib/shared/legacy.svelte.ts',
		"import * as legacy from 'svelte/legacy'",
		1
	],
	['no-restricted-imports', 'src/lib/shared/legacy.svelte.ts', "import {tick} from 'svelte'", 0],
	[
		'no-restricted-imports',
		'src/script-legacy.svelte',
		script("import {run} from 'svelte/legacy'"),
		1
	],
	['no-restricted-imports', 'convex/shared/refusal.ts', "import {Effect} from 'effect'", 1],
	['no-restricted-imports', 'convex/shared/refusal.ts', "import * as E from 'effect/Effect'", 1],
	['no-restricted-imports', 'convex/shared/refusal.ts', "import {v} from 'convex/values'", 0],
	['no-restricted-imports', 'convex/bank/program.ts', "import {Effect} from 'effect'", 0],
	[
		'no-restricted-imports',
		'src/lib/shared/domain/errorCodes.ts',
		"import {Schema} from 'effect'",
		1
	],
	...(['convex/shared/refusal.ts', 'convex/schema.ts'] as const).flatMap((file): typeof cases => [
		[
			'no-restricted-imports',
			file,
			"import {readPublicError} from '../src/lib/shared/domain/errors'",
			1
		],
		[
			'no-restricted-imports',
			file,
			"import type {PublicError} from '../src/lib/shared/domain/errors'",
			0
		],
		[
			'no-restricted-imports',
			file,
			"import {ERROR_REASONS} from '../src/lib/shared/domain/errorCodes'",
			0
		]
	]),
	['result-errors', 'src/fail.ts', 'try { throw Error() }catch{}', 1],
	...[
		'src/try.ts',
		'convex/try.ts',
		'convex/try.test.ts',
		'scripts/try.ts',
		'scripts/try.mjs',
		'e2e/try.ts',
		'e2e/journeys/try.ts',
		'root.config.ts'
	].flatMap((path): typeof cases => [
		['no-try-catch', path, 'try { run() } catch { retry() }', 1],
		['no-try-catch', path, 'try { run() } finally { stop() }', 1],
		['no-try-catch', path, 'void Promise.resolve().then(run).catch(retry).finally(stop)', 0]
	]),
	['no-try-catch', 'src/script-try.svelte', script('try { run() } finally { stop() }'), 1],
	['result-errors', 'scripts/try.ts', 'throw Error()', 0],
	['result-errors', 'src/script-throw.svelte', script('throw Error("failed")'), 1],
	[
		'no-effect-defects',
		'src/script-defect.svelte',
		script('import * as E from "effect/Effect"; E.die("failed")'),
		1
	],
	[
		'typescript/no-explicit-any',
		'src/script-any.svelte',
		script('let {item}:{item:any}=$props()') + '{item}',
		1
	],
	...['src/any.ts', 'convex/any.ts', 'src/any.test.ts'].flatMap((path): typeof cases => [
		['typescript/no-explicit-any', path, 'export const annotated: any = 1;', 1],
		['typescript/no-explicit-any', path, 'export const cast = value as any;', 1],
		['typescript/no-explicit-any', path, 'export const asserted = <any>value;', 1],
		['typescript/no-explicit-any', path, 'export const generic = new Map<string, any>();', 1],
		['typescript/no-explicit-any', path, 'export const safe = value as unknown;', 0]
	]),
	...['src/deep.test.ts', 'convex/deep.test.ts', 'e2e/journeys/deep.test.ts'].flatMap(
		(path): typeof cases => [
			['max-nested-callbacks', path, nestedCallbacks(4), 1],
			['max-nested-callbacks', path, nestedCallbacks(3), 0]
		]
	),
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
	],
	[
		'no-schema-import-cycle',
		'convex/export/functions.ts',
		"import schema from '../schema'; const tables=schema.tables",
		0
	],
	[
		'no-convex-reexports',
		'convex/doors/functions.ts',
		"export const list=query({args:{},handler:read});export const sync=internalAction({args:{},handler:run});export const label='Doors';",
		0
	],
	['no-convex-reexports', 'convex/doors/index.ts', "export {list} from './functions';", 1],
	['no-convex-reexports', 'convex/doors/everything.ts', "export * from './functions.ts';", 1],
	['no-convex-reexports', 'convex/doors/chained.ts', "export {list as rows} from './index';", 1],
	[
		'no-convex-reexports',
		'convex/doors/rebound.ts',
		"import {list,sync as run} from './functions';import * as doors from './functions';export {list};export const again=run;export const third=doors.list;export default list;",
		4
	],
	[
		'no-convex-reexports',
		'convex/doors/helpers.ts',
		"import {list,label as text} from './functions';export {label} from './functions';export {text};export type {Door} from './functions';export const used=()=>list;",
		0
	],
	[
		'budget-mutation-owner',
		'src/lib/features/budget/direct-mutation.svelte',
		script(
			'const set=useMutation(api.budget.functions.setAssigned);const apply=useMutation(api.budget.functions.applyPlan);'
		),
		2
	],
	[
		'budget-mutation-owner',
		'src/lib/features/categories/direct-budget-helper.ts',
		'const { moveMoney } = api.budget.functions; const b = api.budget.functions; b.cover; api.budget["functions"]["assignNeeded"]; api.budget.functions.fundTargets; api.budget.functions.futureMutation;',
		5
	],
	[
		'budget-mutation-owner',
		'src/lib/budget-module-alias.ts',
		'const m = api.budget; m.functions.cover; const { functions } = api.budget; functions.cover; const { functions: f } = m; f.month; api.budget[moduleName].cover;',
		3
	],
	[
		'budget-mutation-owner',
		'src/lib/other-feature-functions.ts',
		'api.categories.functions.setTarget; const { functions } = api.accounts; functions.create;',
		0
	],
	[
		'budget-mutation-owner',
		'src/lib/aliased-budget-import.ts',
		'import { api as x } from "$convex/_generated/api"; x.budget.functions.setAssigned; x.budget.functions.month; const { budget: { functions: { futureMutation, month } } } = x;',
		2
	],
	[
		'budget-mutation-owner',
		'src/lib/nested-destructure-budget.ts',
		'const { budget: { functions: { setAssigned, month } } } = api;',
		1
	],
	[
		'budget-mutation-owner',
		'src/lib/quoted-month-destructure-budget.ts',
		"const { 'month': query } = api.budget.functions;",
		0
	],
	[
		'budget-mutation-owner',
		'src/lib/quoted-budget-alias-destructure.ts',
		"const { 'budget': b } = api; b.functions.setAssigned;",
		1
	],
	[
		'budget-mutation-owner',
		'src/lib/computed-key-destructure-budget.ts',
		'const { [dynamicKey]: fn } = api.budget.functions;',
		1
	],
	[
		'budget-mutation-owner',
		'src/lib/features/budget/budget.svelte.ts',
		'const set=useMutation(api.budget.functions.setAssigned);const apply=useMutation(api.budget.functions.applyPlan);const move=useMutation(api.budget.functions.moveMoney);const cover=useMutation(api.budget.functions.cover);const need=useMutation(api.budget.functions.assignNeeded);const fund=useMutation(api.budget.functions.fundTargets);',
		0
	],
	[
		'budget-mutation-owner',
		'src/lib/budget-query-reader.ts',
		'const q=useQuery(api.budget.functions.month,{month,today});',
		0
	],
	[
		'budget-mutation-owner',
		'src/lib/budget-consumer.test.ts',
		'handle(api.budget.functions.setAssigned,fn);handle(api.budget.functions.applyPlan,fn);',
		0
	]
);

const isTemplate = ([id, path, code]: [string, string, string, number]) =>
	path.endsWith('.svelte') &&
	![
		'shell-queries',
		'budget-mutation-owner',
		'dialog-attempt',
		'keep-in-url',
		'feature-boundaries',
		'no-try-catch',
		'result-errors',
		'no-effect-defects',
		'typescript/no-explicit-any',
		'max-nested-callbacks',
		'no-restricted-imports'
	].includes(id) &&
	!(['banned-copy', 'no-ui-prose'].includes(id) && code.startsWith('<script'));
test.each(cases.filter(isTemplate))('%s in %s', (id, file, code, count) => {
	const reports = lint(file, code).filter((d) => d.rule === 'local/' + id);
	expect(reports, code).toHaveLength(count);
});

const reportedCodes: Record<string, string> = {
	'typescript/no-explicit-any': 'typescript(no-explicit-any)',
	'max-nested-callbacks': 'eslint(max-nested-callbacks)',
	'no-restricted-imports': 'eslint(no-restricted-imports)'
};

test('the project configuration applies each script rule at its boundary', () => {
	const cwd = mkdtempSync(join(tmpdir(), 'budge-oxlint-'));
	onTestFinished(() => {
		rmSync(cwd, { recursive: true, force: true });
	});
	mkdirSync(join(cwd, 'scripts'));
	symlinkSync(resolve('scripts/lint'), join(cwd, 'scripts/lint'));
	symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
	copyFileSync('oxlint.config.ts', join(cwd, 'oxlint.config.ts'));
	const shellQueries = 'src/lib/features/shell/shellQueries.svelte.ts';
	mkdirSync(join(cwd, dirname(shellQueries)), { recursive: true });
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
	copyFileSync(shellQueries, join(cwd, shellQueries));
	const result = spawnSync(
		resolve('node_modules/.bin/oxlint'),
		[
			'--format',
			'json',
			'src',
			'convex',
			'e2e',
			'scripts/doors.ts',
			'scripts/try.ts',
			'scripts/try.mjs',
			'root.config.ts'
		],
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
			return (
				d.filename === path &&
				d.code === (reportedCodes[rule] ?? `local(${rule})`) &&
				line >= first &&
				line <= last
			);
		});
		expect.soft(reports, path + ' ' + rule + ' ' + code).toHaveLength(count);
	}
});

test('the Svelte command reports template expression offenses at their source lines', () => {
	const folder = mkdtempSync('.svelte-kit/lint-handlers-');
	const file = join(folder, 'Handlers.svelte');
	onTestFinished(() => {
		rmSync(folder, { recursive: true, force: true });
	});
	writeFileSync(
		file,
		`<script lang="ts">
import * as E from "effect/Effect";
import { orDie as fatal } from "effect/Effect";
import { api as convexApi } from "$convex/_generated/api";
const Fx = E;
</script>
<button onclick={() => { throw Error("failed"); }}>Save</button>
<button onclick={() => { E.die("failed"); }}>Save</button>
<button onclick={(_event: any) => {}}>Save</button>
<button onclick={() => Fx["dieMessage"]("failed")}>Save</button>
<button onclick={() => fatal(task)}>Save</button>
<button onclick={(E) => E.die()}>Save</button>
<button onclick={(event: MouseEvent) => E.fail(event)}>Save</button>
{#each items as fatal (fatal.id)}<button onclick={() => fatal()}>Save</button>{/each}
<Button>{loading ? 'Loading…' : search ? 'Search more Transactions' : 'Show more'}</Button>
<Button>{search ? 'Search more Transactions' : 'Show more'}</Button>
<p class="text-muted-foreground">Your monthly spending at a glance</p>
<p>Choose an account to start.</p>
<h1>Budget</h1><p class="text-muted-foreground">Net balance {total}</p>
<p>Limit: {limit} Accounts</p>
<Child mutation={api.budget.functions.setAssigned} />
<Child mutation={convexApi.budget.functions.applyPlan} />
<Child query={api.budget.functions.month} />
<button onclick={() => { try { save(); } catch { retry(); } }}>Save</button>
<button onclick={() => { try { save(); } finally { stop(); } }}>Save</button>
{(item as any).name}
{pick<any>(item)}`
	);
	const result = spawnSync('bun', ['scripts/lint/svelte-lint.ts', file], { encoding: 'utf8' });
	expect(result.status, result.stderr).toBe(1);
	const lines = result.stderr.trim().split('\n');
	expect(lines).toHaveLength(14);
	expect(lines[0]).toMatch(/Handlers\.svelte:7:26 local\/result-errors /);
	expect(lines[1]).toMatch(/Handlers\.svelte:8:26 local\/no-effect-defects /);
	expect(lines[2]).toMatch(/Handlers\.svelte:9:27 typescript\/no-explicit-any /);
	expect(lines[3]).toMatch(/Handlers\.svelte:10:\d+ local\/no-effect-defects /);
	expect(lines[4]).toMatch(/Handlers\.svelte:11:\d+ local\/no-effect-defects /);
	expect(lines[5]).toMatch(/Handlers\.svelte:15:10 no-nested-ternary /);
	expect(lines[6]).toMatch(
		/Handlers\.svelte:21:\d+ local\/budget-mutation-owner .*src\/lib\/features\/budget\/budget\.svelte\.ts.*api\.budget\.functions\.setAssigned/
	);
	expect(lines[7]).toMatch(
		/Handlers\.svelte:22:\d+ local\/budget-mutation-owner .*src\/lib\/features\/budget\/budget\.svelte\.ts.*api\.budget\.functions\.applyPlan/
	);
	expect(lines[8]).toMatch(/Handlers\.svelte:24:26 local\/no-try-catch /);
	expect(lines[9]).toMatch(/Handlers\.svelte:25:26 local\/no-try-catch /);
	expect(lines[10]).toMatch(/Handlers\.svelte:26:11 typescript\/no-explicit-any /);
	expect(lines[11]).toMatch(/Handlers\.svelte:27:7 typescript\/no-explicit-any /);
	expect(lines[12]).toMatch(/Handlers\.svelte:17:34 local\/no-ui-prose /);
	expect(lines[13]).toMatch(/Handlers\.svelte:18:4 local\/no-ui-prose /);
});

const nestedBlocks = {
	if: ['{#if ready}', '{/if}'],
	each: ['{#each rows as row (row)}', '{/each}'],
	await: ['{#await rows then row}', '{/await}'],
	key: ['{#key rows}', '{/key}']
} as const;

test.each(Object.values(nestedBlocks))(
	'a template may nest three blocks but not a fourth %s',
	(open, close) => {
		const [openIf, closeIf] = nestedBlocks.if;
		const inside = (depth: number) =>
			openIf.repeat(depth) + open + '{total}' + close + closeIf.repeat(depth);

		expect(lint('src/deep.svelte', inside(2))).toEqual([]);
		expect(lint('src/deep.svelte', inside(3))).toMatchObject([
			{ rule: 'local/template-depth', line: 1, column: 3 * openIf.length + 1 }
		]);
	}
);

test('an else-if branch keeps the depth of its chain, and a snippet counts where it is written', () => {
	const inThreeBlocks = (inner: string) => '{#if a}{#key b}' + inner + '{/key}{/if}';
	const chain = '{#if c}{c}{:else if d}{d}{:else if e}{e}{:else}{total}{/if}';
	const snippet = '{#snippet row()}{#if d}{d}{/if}{/snippet}';

	expect(lint('src/deep.svelte', inThreeBlocks(chain))).toEqual([]);
	expect(lint('src/deep.svelte', inThreeBlocks('{#if c}' + snippet + '{/if}'))).toMatchObject([
		{ rule: 'local/template-depth' }
	]);
	expect(lint('src/deep.svelte', snippet + inThreeBlocks('{#if c}{@render row()}{/if}'))).toEqual(
		[]
	);
});

test('an inline handler may nest three statements but not a fourth', () => {
	const handler = (body: string) => '<button onclick={() => {' + body + '}}>Save</button>';
	const nested = (depth: number) => 'if (ready) {'.repeat(depth) + 'save();' + '}'.repeat(depth);
	const chain = 'if (a) { save(); } else if (b) { save(); } else if (c) { save(); }';

	expect(lint('src/deep.svelte', handler(nested(3)))).toEqual([]);
	expect(lint('src/deep.svelte', handler('for (;;) { while (ready) {' + chain + '} }'))).toEqual(
		[]
	);
	expect(lint('src/deep.svelte', handler(nested(4)))).toMatchObject([{ rule: 'max-depth' }]);
	expect(
		lint(
			'src/deep.svelte',
			handler('for (;;) { while (ready) { switch (kind) { case 1: ' + nested(1) + ' } } }')
		)
	).toMatchObject([{ rule: 'max-depth' }]);
});
