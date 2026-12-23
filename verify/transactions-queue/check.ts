import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const MODULE = 'RegisterOperations';
const spec = join(here, `${MODULE}.tla`);

const JAVA = 'java@temurin-25';
const TLC =
	'http:tla2tools[url=https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar,checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88]@1.7.4';

const FEATURE = 'src/lib/features/transactions';
const SOURCES: Readonly<Record<string, string>> = {
	ops: `${FEATURE}/domain/rowOperations.ts`,
	que: `${FEATURE}/domain/triageQueue.ts`,
	ord: `${FEATURE}/domain/heldOrder.ts`,
	out: `${FEATURE}/domain/outgoingRows.ts`,
	reg: `${FEATURE}/register.svelte.ts`,
	com: `${FEATURE}/composer.svelte.ts`,
	tri: `${FEATURE}/triage.svelte.ts`,
	sel: `${FEATURE}/selection.svelte.ts`,
	und: `${FEATURE}/registerUndo.svelte.ts`,
	hel: `${FEATURE}/heldOrder.svelte.ts`,
	row: `${FEATURE}/registerRows.svelte.ts`,
	pag: `${FEATURE}/paginatedQuery.svelte.ts`,
	fil: `${FEATURE}/registerFilters.svelte.ts`,
	fac: `${FEATURE}/rowFacts.ts`,
	srv: 'convex/transactions/functions.ts',
	led: 'convex/transactions/ledger.ts',
	cli: 'node_modules/convex/src/browser/sync/client.ts',
	req: 'node_modules/convex/src/browser/sync/request_manager.ts'
};

const SCOPES = [
	'RegisterOperations',
	'RegisterOperationsBulk',
	'RegisterOperationsSelect',
	'RegisterOperationsHeld',
	'RegisterOperationsSections',
	'RegisterOperationsCreate',
	'RegisterOperationsTriage',
	'RegisterOperationsCards'
] as const;
const MIXED = 'RegisterOperationsMixed';
type Scope = (typeof SCOPES)[number] | typeof MIXED;
const RUNS = { small: 60, mixed: 120 };

const HOLDS = 'holds';

interface Control {
	readonly scope: Scope;
	readonly rule: string;
	readonly variant: string;
}

const CONTROLS: readonly Control[] = [
	{ scope: 'RegisterOperations', rule: 'LatestWins', variant: 'SettleClobbers' },
	{ scope: 'RegisterOperations', rule: 'RefusalRestores', variant: 'KeepRefused' },
	{ scope: 'RegisterOperations', rule: 'UndoOnlyConfirmed', variant: 'UndoBeforeConfirm' },
	{ scope: 'RegisterOperations', rule: 'UndoOwnership', variant: 'NoRetire' },
	{ scope: 'RegisterOperationsSelect', rule: 'SelectionOwnership', variant: 'EndAnyVisit' },
	{ scope: 'RegisterOperationsSelect', rule: 'SelectionOwnership', variant: 'ClearAnySelection' },
	{ scope: 'RegisterOperationsHeld', rule: 'NoMoveUnderFinger', variant: 'NoHold' },
	{ scope: 'RegisterOperationsCreate', rule: 'NoLostDraft', variant: 'DropRefusedDraft' },
	{ scope: 'RegisterOperationsCreate', rule: 'NoDuplicateCreate', variant: 'NoReconcile' },
	{ scope: 'RegisterOperationsCreate', rule: 'NoDuplicateCreate', variant: 'KeepKnown' },
	{ scope: 'RegisterOperations', rule: 'SilentAfterDestroy', variant: 'NoDestroyCheck' },
	{ scope: 'RegisterOperationsTriage', rule: 'RefusalReturns', variant: 'SwallowLateRefusal' },
	{ scope: 'RegisterOperationsTriage', rule: 'CardMovesByHand', variant: 'RefusalJumps' },
	{ scope: 'RegisterOperationsTriage', rule: 'CardMovesByHand', variant: 'LeaveAnyVisit' },
	{ scope: 'RegisterOperationsTriage', rule: 'SilentAfterDestroy', variant: 'LateHandOff' },
	{ scope: 'RegisterOperationsHeld', rule: 'LatestWins', variant: 'BulkLeavesHeld' },
	{ scope: 'RegisterOperationsCreate', rule: 'NoDuplicateCreate', variant: 'ForgetOwnCreates' },
	{
		scope: 'RegisterOperationsSections',
		rule: 'NoMoveUnderFinger',
		variant: 'AnchorAcrossSections'
	},
	{ scope: 'RegisterOperationsTriage', rule: 'LatestWins', variant: 'PickOverTransfer' },
	{ scope: 'RegisterOperationsCards', rule: 'CardMovesByHand', variant: 'SettleMidAnswer' }
];

interface Finding {
	readonly scope: Scope;
	readonly rule: string;
	readonly repair: string;
}

const FINDINGS: readonly Finding[] = [];
const REPAIRS = FINDINGS.map(({ repair }) => repair);

interface BarredStep extends Control {
	readonly step: string;
}

const BARRED_STEPS: readonly BarredStep[] = [
	{
		step: 'reject',
		scope: 'RegisterOperationsTriage',
		rule: 'NeverRejects',
		variant: 'PickOverTransfer'
	}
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
	readonly repairs: readonly string[];
	readonly rules: 'every rule' | readonly string[];
}

const setOf = (names: readonly string[]) => `{${names.map((name) => `"${name}"`).join(', ')}}`;

async function writeModel(out: string, { name, scope, variant, repairs, rules }: Model) {
	const folder = join(out, name);
	await mkdir(folder, { recursive: true });
	const config = await readFile(join(here, `${scope}.cfg`), 'utf8');
	const [setup = '', listed = ''] = config.split(/^INVARIANTS$/m);
	const checked = rules === 'every rule' ? listed : rules.join('\n');
	const invariants = checked === '' ? '' : `INVARIANTS\n${checked}\n`;
	const constants = setup
		.replace('Variant = {}', `Variant = ${setOf(variant)}`)
		.replace('Repairs = {}', `Repairs = ${setOf(repairs)}`);
	await writeFile(join(folder, `${MODULE}.cfg`), constants + invariants);
	await writeFile(join(folder, `${MODULE}.tla`), await readFile(spec, 'utf8'));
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
		join(folder, `${MODULE}.cfg`),
		join(folder, `${MODULE}.tla`)
	]);
}

async function checkModel(tools: Tools, out: string, model: Model, expected: string) {
	const folder = await writeModel(out, model);
	const { output } = await runTlc(tools, folder, []);
	const file = join(folder, 'tlc.txt');
	await writeFile(file, output);
	const broken = /Invariant (\w+) is violated/.exec(output)?.[1];
	const stuck = output.includes('Deadlock reached') ? 'deadlock' : undefined;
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
		{ NODE_ENV: 'production', NO_COLOR: '1', TRANSACTIONS_QUEUE_TRACES: traces }
	);
	const tally = /^\s*Tests\s+(.*)$/m.exec(output)?.[1];
	if (code === 0 && tally !== undefined) return { verdict: 'agrees', detail: tally };
	const file = `${traces}.replay.txt`;
	await writeFile(file, output);
	const state = /AssertionError: (state \d+)/.exec(output)?.[1];
	return state === undefined
		? { verdict: 'did not run', detail: file }
		: { verdict: 'disagrees', detail: `${state}: ${file}` };
}

async function replay(name: string, traces: string): Promise<Outcome> {
	const { verdict, detail } = await runReplay(traces);
	return { name, ok: verdict === 'agrees', detail: `real code ${verdict}, ${detail}` };
}

async function checkControl(tools: Tools, out: string, { scope, rule, variant }: Control) {
	const model: Model = {
		name: `control ${variant} ${rule}`,
		scope,
		variant: [variant],
		repairs: REPAIRS,
		rules: [rule]
	};
	const caught = await checkModel(tools, out, model, rule);
	const { verdict, detail } = await runReplay(join(out, model.name, 'tlc.txt'));
	const outcome = {
		agrees: 'HAS THIS BUG',
		disagrees: 'leaves the broken path',
		'did not run': 'did not run'
	}[verdict];
	return [
		caught,
		{
			name: `real code against ${variant}`,
			ok: verdict === 'disagrees',
			detail: `real code ${outcome}, ${detail}`
		}
	];
}

async function checkFinding(tools: Tools, out: string, { scope, rule, repair }: Finding) {
	const name = `finding ${repair} ${rule}`;
	const model: Model = {
		name,
		scope,
		variant: [],
		repairs: REPAIRS.filter((other) => other !== repair),
		rules: [rule]
	};
	const found = await checkModel(tools, out, model, rule);
	const path = join(out, name, 'tlc.txt');
	const { verdict, detail } = await runReplay(path);
	const outcome = {
		agrees: `real code HAS THIS BUG: ${path}`,
		disagrees: `real code no longer does this, so remove the finding: ${detail}`,
		'did not run': `real code did not run: ${detail}`
	}[verdict];
	return { name, ok: false, detail: `${found.detail}, ${outcome}` };
}

const stepsSeen = new Set<string>();

function noteSteps(trace: string) {
	for (const [, step = ''] of trace.matchAll(/\bdo \|-> "(\w+)"/g)) stepsSeen.add(step);
}

function checkBarredStep(tools: Tools, out: string, { step, scope, rule, variant }: BarredStep) {
	const model = {
		name: `barred ${step}`,
		scope,
		variant: [variant],
		repairs: REPAIRS,
		rules: [rule]
	};
	return checkModel(tools, out, model, rule);
}

async function replayRandomRuns(tools: Tools, out: string, scope: Scope): Promise<Outcome> {
	const model = {
		name: `random-${scope}`,
		scope,
		variant: [],
		repairs: [],
		rules: []
	};
	const folder = await writeModel(out, model);
	const traces = join(folder, 'traces');
	await mkdir(traces);
	const { output } = await runTlc(tools, folder, [
		'-seed',
		'1',
		'-depth',
		'45',
		'-simulate',
		`num=${String(scope === MIXED ? RUNS.mixed : RUNS.small)},file=${join(traces, 'run')}`
	]);
	await writeFile(join(folder, 'tlc.txt'), output);
	for (const name of await readdir(traces)) {
		noteSteps(await readFile(join(traces, name), 'utf8'));
	}
	return await replay(`replay ${scope}`, traces);
}

async function checkEveryStepReplayed(): Promise<Outcome> {
	const text = await readFile(spec, 'utf8');
	const steps = new Set(
		[...text.matchAll(/\bStep(?:On|With)?\((?:IF late THEN )?"(\w+)"(?: ELSE "(\w+)")?/g)].flatMap(
			([, first = '', second]) => (second === undefined ? [first] : [first, second])
		)
	);
	for (const { step } of BARRED_STEPS) steps.delete(step);
	const missed = [...steps].filter((step) => !stepsSeen.has(step));
	return {
		name: 'every step replayed',
		ok: steps.size > 0 && missed.length === 0,
		detail: `${String(steps.size - missed.length)} of ${String(steps.size)}${missed.map((step) => `, never ${step}`).join('')}`
	};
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
	const out = await mkdtemp(join(tmpdir(), 'transactions-queue-'));
	const tools = await findTools();
	const jobs: (() => Promise<Outcome | Outcome[]>)[] = [
		checkCodeReferences,
		...SCOPES.map((scope) => {
			const name = `${REPAIRS.length === 0 ? 'as written' : 'findings repaired'} ${scope}`;
			const model = { name, scope, variant: [], repairs: REPAIRS, rules: 'every rule' as const };
			return () => checkModel(tools, out, model, HOLDS);
		}),
		...CONTROLS.map((control) => () => checkControl(tools, out, control)),
		...([MIXED, ...SCOPES] as const).map((scope) => () => replayRandomRuns(tools, out, scope)),
		...BARRED_STEPS.map((barred) => () => checkBarredStep(tools, out, barred)),
		...FINDINGS.map((finding) => () => checkFinding(tools, out, finding))
	];
	const outcomes: Outcome[][] = [];
	const waiting = jobs.entries();
	const work = async () => {
		for (const [index, job] of waiting) outcomes[index] = [await job()].flat();
	};
	const workers = Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)));
	await Promise.all(Array.from({ length: workers }, work));
	report([...outcomes.flat(), await checkEveryStepReplayed()]);
	console.log(`TLC output: ${out}`);
}

const [flag, trace] = process.argv.slice(2);
if (flag === undefined) await checkEverything();
else if (flag === '--replay' && trace !== undefined) {
	report([await replay('replay', resolve(trace))]);
} else {
	console.error('usage: bun verify/transactions-queue/check.ts [--replay TLC_OUTPUT]');
	process.exitCode = 2;
}
