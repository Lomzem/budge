import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const spec = join(here, 'BudgetQueue.tla');

const JAVA = 'java@temurin-25';
const TLC =
	'http:tla2tools[url=https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar,checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88]@1.7.4';

const SOURCES: Readonly<Record<string, string>> = {
	ctl: 'src/lib/features/budget/budget.svelte.ts',
	inp: 'src/lib/features/budget/assigned-input.svelte',
	dom: 'src/lib/features/budget/domain/budget.ts',
	mon: 'src/lib/shared/domain/money.ts',
	srv: 'convex/budget/functions.ts',
	mod: 'convex/budget/model.ts',
	cli: 'node_modules/convex/src/browser/sync/client.ts',
	req: 'node_modules/convex/src/browser/sync/request_manager.ts',
	opt: 'node_modules/convex/src/browser/sync/optimistic_updates_impl.ts',
	ada: 'node_modules/convex-svelte/dist/client.svelte.js'
};

const SCOPES = [
	'BudgetQueue',
	'BudgetQueueRows',
	'BudgetQueueReads',
	'BudgetQueueHistory'
] as const;
type Scope = (typeof SCOPES)[number];

const DEADLOCK = 'NoDeadlock';
const WHEN_SHOWN = 'WhenShown';
const HOLDS = 'holds';
const REPAIRS = ['WaitForSaves', 'TrustOnlyAnsweredMonth'];

interface Finding {
	readonly name: string;
	readonly scope: Scope;
	readonly rule: string;
}

const FINDINGS: readonly Finding[] = [
	{ name: 'flush-before-save-lands', scope: 'BudgetQueue', rule: 'ConfirmedBase' },
	{ name: 'old-month-result', scope: 'BudgetQueueReads', rule: 'ConfirmedBase' }
];

interface Control {
	readonly scope: Scope;
	readonly rule: string;
	readonly variant: readonly string[];
	readonly shownWhen?: string;
	readonly looksTheSame?: boolean;
}

const PAGE_SETTLED = 'ready = <<>>';
const UNDO_FINISHED = 'ready = <<>> /\\ calls = <<>> /\\ budgets.history > 0';

const CONTROLS: readonly Control[] = [
	{ scope: 'BudgetQueue', rule: 'SingleConsumption', variant: ['KeepQueueOnDispatch'] },
	{ scope: 'BudgetQueue', rule: 'ConfirmedBase', variant: [...REPAIRS, 'ResolveWhilePending'] },
	{
		scope: 'BudgetQueueReads',
		rule: 'EpochValidity',
		variant: ['NoEpochCheck'],
		looksTheSame: true
	},
	{ scope: 'BudgetQueue', rule: 'RefusalOwnership', variant: ['ClearAnyRefusal'] },
	{ scope: 'BudgetQueue', rule: 'MonthCategoryIsolation', variant: ['SaveUnderViewedMonth'] },
	{
		scope: 'BudgetQueueHistory',
		rule: 'ReceiptAccuracy',
		variant: ['ClientReceipt'],
		shownWhen: UNDO_FINISHED
	},
	{ scope: 'BudgetQueueHistory', rule: 'GuardedUndo', variant: ['NoExpectedGuard'] },
	{ scope: 'BudgetQueue', rule: 'SilentAfterDestroy', variant: ['NoDestroyCheck'] },
	{ scope: 'BudgetQueue', rule: 'NoLostEdit', variant: ['DropDeltaOnFailedRead'] },
	{ scope: 'BudgetQueue', rule: 'NoStrandedEdit', variant: ['FlushBeforeDecrement'] },
	{ scope: 'BudgetQueue', rule: 'NoStrandedEdit', variant: ['NoReadRetry'] },
	{ scope: 'BudgetQueue', rule: 'ConfirmedBase', variant: ['WaitForSaves'] },
	{ scope: 'BudgetQueue', rule: 'ConfirmedBase', variant: ['TrustOnlyAnsweredMonth'] },
	{ scope: 'BudgetQueueRows', rule: DEADLOCK, variant: ['FlushBeforeDecrement'] }
];

interface Outcome {
	readonly name: string;
	readonly ok: boolean;
	readonly detail: string;
}

interface Finished {
	readonly code: number | null;
	readonly output: string;
}

function runCommand(command: string, args: readonly string[], env: NodeJS.ProcessEnv = {}) {
	return new Promise<Finished>((done, fail) => {
		const child = spawn(command, args, { cwd: root, env: { ...process.env, ...env } });
		let output = '';
		child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
		child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
		child.on('error', fail);
		child.on('close', (code) => {
			done({ code, output });
		});
	});
}

async function mise(...args: string[]) {
	const { code, output } = await runCommand('mise', args);
	return code === 0 ? output.trim() : undefined;
}

async function findTools() {
	const find = async () => {
		const [folder, java] = await Promise.all([
			mise('where', TLC),
			mise('which', 'java', '--tool', JAVA)
		]);
		return folder === undefined || java === undefined
			? undefined
			: { jar: join(folder, 'tla2tools.jar'), java };
	};
	const found = (await find()) ?? (await mise('install', JAVA, TLC), await find());
	if (found === undefined) throw new Error('mise could not install Java and TLC.');
	return found;
}

type Tools = Awaited<ReturnType<typeof findTools>>;

interface Model {
	readonly name: string;
	readonly scope: Scope;
	readonly variant: readonly string[];
	readonly rules: (rule: string) => boolean;
	readonly shownWhen?: string;
}

async function writeModel(out: string, { name, scope, variant, rules, shownWhen }: Model) {
	const folder = join(out, name);
	await mkdir(folder, { recursive: true });
	const config = await readFile(join(here, `${scope}.cfg`), 'utf8');
	const [setup = '', listed = ''] = config.split(/^INVARIANTS$/m);
	const kept = listed
		.split('\n')
		.map((line) => line.trim())
		.filter((rule) => rule !== '' && rules(rule));
	const checked = shownWhen === undefined ? kept : kept.map((rule) => `${rule}${WHEN_SHOWN}`);
	const definitions =
		shownWhen === undefined
			? ''
			: kept.map((rule) => `${rule}${WHEN_SHOWN} == (${shownWhen}) => ${rule}\n`).join('');
	const changes = variant.map((change) => `"${change}"`).join(', ');
	const invariants = checked.length === 0 ? '' : `INVARIANTS\n${checked.join('\n')}\n`;
	await writeFile(
		join(folder, 'BudgetQueue.cfg'),
		setup.replace('Variant = {}', `Variant = {${changes}}`) + invariants
	);
	const text = await readFile(spec, 'utf8');
	await writeFile(
		join(folder, 'BudgetQueue.tla'),
		text.replace(/^={4,}\s*$/m, () => `${definitions}====`)
	);
	return folder;
}

function runTlc({ jar, java }: Tools, folder: string, options: readonly string[]) {
	return runCommand(java, [
		'-XX:+UseSerialGC',
		'-Xmx2g',
		`-Djava.io.tmpdir=${folder}`,
		'-cp',
		jar,
		'tlc2.TLC',
		'-nowarning',
		'-workers',
		'1',
		'-metadir',
		join(folder, 'states'),
		...options,
		'-config',
		join(folder, 'BudgetQueue.cfg'),
		join(folder, 'BudgetQueue.tla')
	]);
}

async function checkModel(tools: Tools, out: string, model: Model, expected: string) {
	const folder = await writeModel(out, model);
	const { output } = await runTlc(tools, folder, []);
	const file = join(folder, 'tlc.txt');
	await writeFile(file, output);
	const broken = /Invariant (\w+) is violated/.exec(output)?.[1]?.replace(WHEN_SHOWN, '');
	const stuck = output.includes('Deadlock reached') ? DEADLOCK : undefined;
	const complete = output.includes('No error has been found') ? HOLDS : undefined;
	const verdict = broken ?? stuck ?? complete ?? 'TLC error';
	const states = [...output.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? '?';
	const steps = [...output.matchAll(/^State \d+:/gm)].length;
	const seconds = /Finished in (\S+)/.exec(output)?.[1] ?? '?';
	const shape = verdict === HOLDS ? `${states} states` : `${String(steps)}-state path`;
	const surprise = verdict === expected ? '' : `, expected ${expected}: ${file}`;
	return {
		name: model.name,
		ok: verdict === expected,
		detail: `${verdict}, ${shape}, ${seconds}${surprise}`
	};
}

interface Replay {
	readonly verdict: 'agrees' | 'disagrees' | 'did not run';
	readonly detail: string;
}

async function runReplay(traces: string): Promise<Replay> {
	const { code, output } = await runCommand(
		join(root, 'node_modules/.bin/vitest'),
		['run', '--config', join(here, 'replay/vitest.config.ts')],
		{ NODE_ENV: 'production', NO_COLOR: '1', BUDGET_QUEUE_TRACES: traces }
	);
	const tally = /^\s*Tests\s+(.*)$/m.exec(output)?.[1];
	if (code === 0 && tally !== undefined) return { verdict: 'agrees', detail: tally };
	const file = `${traces}.replay.txt`;
	await writeFile(file, output);
	const state = /AssertionError: (state \d+|the server answer)/.exec(output)?.[1];
	return state === undefined
		? { verdict: 'did not run', detail: file }
		: { verdict: 'disagrees', detail: `${state}: ${file}` };
}

async function replay(name: string, traces: string): Promise<Outcome> {
	const { verdict, detail } = await runReplay(traces);
	return { name, ok: verdict === 'agrees', detail: `real code ${verdict}, ${detail}` };
}

async function checkControl(tools: Tools, out: string, control: Control) {
	const { scope, rule, variant, shownWhen = PAGE_SETTLED, looksTheSame = false } = control;
	const change = variant.at(-1) ?? '';
	const model: Model = {
		name: `control ${change} ${rule}`,
		scope,
		variant,
		rules: (listed) => listed === rule,
		shownWhen
	};
	const caught = await checkModel(tools, out, model, rule);
	if (REPAIRS.includes(change) || rule === DEADLOCK || looksTheSame) return [caught];
	const { verdict, detail } = await runReplay(join(out, model.name, 'tlc.txt'));
	const outcome = {
		agrees: 'HAS THIS BUG',
		disagrees: 'leaves the broken path',
		'did not run': 'did not run'
	}[verdict];
	return [
		caught,
		{
			name: `real code against ${change}`,
			ok: verdict === 'disagrees',
			detail: `real code ${outcome}, ${detail}`
		}
	];
}

async function replayRandomRuns(tools: Tools, out: string, scope: Scope): Promise<Outcome> {
	const name = `replay ${scope}`;
	const model = { name: `random-${scope}`, scope, variant: [], rules: () => false };
	const folder = await writeModel(out, model);
	const traces = join(folder, 'traces');
	await mkdir(traces);
	const { output } = await runTlc(tools, folder, [
		'-seed',
		'1',
		'-depth',
		'40',
		'-simulate',
		`num=60,file=${join(traces, 'run')}`
	]);
	await writeFile(join(folder, 'tlc.txt'), output);
	return await replay(name, traces);
}

async function checkFinding(tools: Tools, out: string, finding: Finding): Promise<Outcome[]> {
	const model: Model = {
		name: `finding ${finding.name}`,
		scope: finding.scope,
		variant: [],
		rules: (rule) => rule === finding.rule
	};
	const found = await checkModel(tools, out, model, finding.rule);
	return [found, await replay(`replay ${finding.name}`, join(out, model.name, 'tlc.txt'))];
}

async function checkCodeReferences(): Promise<Outcome> {
	const text = await readFile(spec, 'utf8');
	const references = [...text.matchAll(/^\\\* ([a-z]{3}):(\d+) (.+)$/gm)];
	const wrong: string[] = [];
	for (const [, source = '', line = '', words = ''] of references) {
		const file = SOURCES[source] ?? source;
		const lines = (await readFile(join(root, file), 'utf8')).split('\n');
		if (lines[Number(line) - 1]?.includes(words) === true) continue;
		const now = lines.flatMap((code, index) => (code.includes(words) ? [index + 1] : []));
		const place = now.length === 0 ? 'gone' : `now at ${now.join(', ')}`;
		wrong.push(`\n    ${file}:${line} ${words}: ${place}`);
	}
	return {
		name: 'code references',
		ok: references.length > 0 && wrong.length === 0,
		detail: `${String(references.length - wrong.length)} of ${String(references.length)} match${wrong.join('')}`
	};
}

function report(outcomes: readonly Outcome[]) {
	for (const { name, ok, detail } of outcomes) {
		console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail}`);
		if (!ok) process.exitCode = 1;
	}
}

async function checkEverything() {
	const out = await mkdtemp(join(tmpdir(), 'budget-queue-'));
	const tools = await findTools();
	const open = new Set(FINDINGS.map(({ rule }) => rule));
	const jobs: (() => Promise<Outcome | Outcome[]>)[] = [
		checkCodeReferences,
		...SCOPES.map((scope) => {
			const model = {
				name: `as written ${scope}`,
				scope,
				variant: [],
				rules: (rule: string) => !open.has(rule)
			};
			return () => checkModel(tools, out, model, HOLDS);
		}),
		...FINDINGS.map((finding) => () => checkFinding(tools, out, finding)),
		...SCOPES.map((scope) => {
			const model = { name: `repaired ${scope}`, scope, variant: REPAIRS, rules: () => true };
			return () => checkModel(tools, out, model, HOLDS);
		}),
		...CONTROLS.map((control) => () => checkControl(tools, out, control)),
		...SCOPES.map((scope) => () => replayRandomRuns(tools, out, scope))
	];
	const outcomes: Outcome[][] = [];
	const waiting = jobs.entries();
	const work = async () => {
		for (const [index, job] of waiting) outcomes[index] = [await job()].flat();
	};
	const workers = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)));
	await Promise.all(Array.from({ length: workers }, work));
	report(outcomes.flat());
	console.log(`TLC output: ${out}`);
}

const [flag, trace] = process.argv.slice(2);
if (flag === undefined) await checkEverything();
else if (flag === '--replay' && trace !== undefined) {
	report([await replay('replay', resolve(trace))]);
} else {
	console.error('usage: bun verify/budget-queue/check.ts [--replay TLC_OUTPUT]');
	process.exitCode = 2;
}
