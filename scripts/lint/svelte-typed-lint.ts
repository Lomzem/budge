import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, globSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { TraceMap, traceSegment } from '@jridgewell/trace-mapping';
import { parseSync, Visitor } from 'oxc-parser';
import { svelte2tsx } from 'svelte2tsx';
import { withCleanup } from '../local/cleanup';
import typed from './typed-rules.json';

interface Diagnostic {
	filename: string;
	code: string;
	message: string;
	labels: { span: { line: number; column: number; offset: number; length: number } }[];
}
const files = process.argv.slice(2);
if (!files.length) files.push(...globSync('src/**/*.svelte'));
if (!files.length) throw new Error('No Svelte files to lint');
const mirror = mkdtempSync('.svelte-kit/lint-mirror-');
function propsBindings(code: string) {
	const positions = new Set<number>();
	const visitor = new Visitor({
		VariableDeclarator(node) {
			const init = node.init;
			if (
				init?.type === 'CallExpression' &&
				init.callee.type === 'Identifier' &&
				init.callee.name === '$props'
			)
				positions.add(Buffer.byteLength(code.slice(0, node.id.start)));
		}
	});
	visitor.visit(parseSync('component.ts', code).program);
	return positions;
}
function emit(filename: string) {
	const source = readFileSync(filename, 'utf8');
	const { code, map } = svelte2tsx(source, { filename, isTsFile: true, mode: 'ts' });
	const path = resolve(mirror, relative('.', filename) + '.ts');
	if (!path.startsWith(resolve(mirror) + '/') || !map.mappings)
		throw new Error('Missing Svelte map for ' + filename);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, code, { flag: 'wx' });
	return {
		path,
		filename,
		props: propsBindings(code),
		map: new TraceMap(JSON.stringify(map)),
		source: source.split('\n'),
		generated: code.split('\n')
	};
}
function run() {
	const emitted = new Map(
		files.map((file) => {
			const component = emit(file);
			return [component.path, component];
		})
	);
	writeFileSync(
		mirror + '/tsconfig.json',
		JSON.stringify({
			extends: '../../tsconfig.json',
			compilerOptions: {
				rootDirs: ['.', '../..', '../types'],
				paths: {
					'$lib/*': ['./src/lib/*', '../../src/lib/*'],
					'$convex/*': ['../../convex/*'],
					'$app/types': ['../types/index.d.ts']
				}
			},
			include: ['./**/*.ts', '../*.d.ts', '../../src/**/*.d.ts'],
			files: [
				'../../node_modules/svelte2tsx/svelte-shims-v4.d.ts',
				'../../node_modules/svelte2tsx/svelte-jsx-v4.d.ts'
			]
		})
	);
	writeFileSync(
		mirror + '/.oxlintrc.json',
		JSON.stringify({ plugins: ['typescript'], categories: { correctness: 'off' }, rules: typed })
	);
	const result = spawnSync(
		resolve('node_modules/.bin/oxlint'),
		['--type-aware', '--format', 'json', '-c', '.oxlintrc.json', '--no-ignore=vcs', '.'],
		{ cwd: mirror, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
	);
	if (result.error) throw result.error;
	if (result.status !== 0 && result.status !== 1) throw new Error(result.stderr + result.stdout);
	const { diagnostics, number_of_files } = JSON.parse(result.stdout) as {
		diagnostics: Diagnostic[];
		number_of_files: number;
	};
	if (number_of_files !== files.length || (result.status === 1 && !diagnostics.length))
		throw new Error(
			result.stderr +
				'Expected ' +
				String(files.length) +
				' checked files, got ' +
				String(number_of_files)
		);
	for (const diagnostic of diagnostics) report(diagnostic, emitted);
}
function report(
	{ filename, labels, code, message }: Diagnostic,
	emitted: Map<string, ReturnType<typeof emit>>
) {
	const component = emitted.get(resolve(mirror, filename));
	const span = labels[0]?.span;
	if (!component || !span) throw new Error(filename + ': ' + message);
	const line = span.line - 1;
	const column = span.column - 1;
	const segment = traceSegment(component.map, line, column);
	if (!segment || segment.length === 1 || segment[0] !== column) return;
	const [, , row, col] = segment;
	if (code === 'typescript(no-unsafe-assignment)' && component.props.has(span.offset)) return;
	if (component.source[row]?.[col] !== component.generated[line]?.[column]) return;
	console.error(`${component.filename}:${String(row + 1)}:${String(col + 1)} ${code} ${message}`);
	process.exitCode = 1;
}
await withCleanup(run, () => {
	rmSync(mirror, { recursive: true, force: true });
});
