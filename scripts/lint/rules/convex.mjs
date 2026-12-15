import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseSync } from 'oxc-parser';
const unwrap = (node) =>
	/^TS(AsExpression|SatisfiesExpression|NonNullExpression|TypeAssertion|InstantiationExpression)$/.test(
		node?.type
	)
		? unwrap(node.expression)
		: node;
const value = (node) =>
	unwrap(node)?.value ??
	(node?.expressions?.length === 0 ? node.quasis[0].value.cooked : undefined);
const key = (node) => node?.name ?? value(node);
const field = (node, name) => unwrap(node)?.properties?.find((p) => key(p.key) === name)?.value;
const method = (node) => key(node?.callee?.property);
const registrar = /^(?:query|mutation|action|internalQuery|internalMutation|internalAction)$/;
function registration(context, report) {
	return {
		VariableDeclarator(node) {
			const call = unwrap(node.init);
			if (
				node.parent.parent?.type !== 'ExportNamedDeclaration' ||
				call?.type !== 'CallExpression' ||
				!registrar.test(call.callee.name)
			)
				return;
			const arg = unwrap(call.arguments[0]);
			if (arg) report(arg);
		}
	};
}
function binding(context, node) {
	for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
		const variable = scope.set.get(node.name);
		if (variable) return variable.defs[0]?.node;
	}
}
function database(context, node) {
	if (node?.type === 'MemberExpression') return key(node.property) === 'db';
	if (node?.type !== 'Identifier') return false;
	const def = binding(context, node);
	return (
		node.name === 'db' ||
		key(def?.init?.property) === 'db' ||
		def?.id?.properties?.some((p) => key(p.key) === 'db' && p.value?.name === node.name)
	);
}
function query(context, expr, seen = new Set()) {
	const node = unwrap(expr);
	if (!node || seen.has(node)) return false;
	seen.add(node);
	if (node.type === 'Identifier') return query(context, binding(context, node)?.init, seen);
	if (method(node) === 'query') return database(context, node.callee.object);
	return (
		['order', 'filter', 'withIndex', 'withSearchIndex'].includes(method(node)) &&
		query(context, node.callee.object, seen)
	);
}
function indexFields(options) {
	return unwrap(field(options, 'fields') ?? options)?.elements?.map(value);
}
function redundant(node, report) {
	const indexes = [];
	let call = node;
	while (
		call.parent?.type === 'MemberExpression' &&
		call.parent.parent?.type === 'CallExpression'
	) {
		call = call.parent.parent;
		if (method(call) !== 'index') continue;
		const options = unwrap(call.arguments[1]);
		const staged = field(options, 'staged');
		if (staged && value(staged) !== false) continue;
		const fields = indexFields(options);
		if (fields && fields.length && fields.every((f) => typeof f === 'string'))
			indexes.push({ fields, node: call.arguments[0] });
	}
	for (const [i, index] of indexes.entries()) {
		if (
			indexes.some(
				({ fields }, j) =>
					(fields.length > index.fields.length || j < i) &&
					index.fields.every((f, k) => fields[k] === f)
			)
		)
			report(index.node);
	}
}
function schemaPath(file, source) {
	if (!source?.startsWith('.')) return;
	const path = resolve(dirname(file), source).replace(/\.[cm]?[jt]sx?$/, '');
	return ['.ts', '.tsx', '.js', '.mjs', '.mts', '.jsx', '/index.ts', '/index.js']
		.map((ext) => path + ext)
		.find((p) => statSync(p, { throwIfNoEntry: false })?.isFile());
}
function reaches(file, target, seen = new Set()) {
	if (!file || seen.has(file)) return false;
	if (file === target) return true;
	seen.add(file);
	const { body } = parseSync(file, readFileSync(file, 'utf8')).program;
	return body.some(
		(node) =>
			node.importKind !== 'type' &&
			node.exportKind !== 'type' &&
			reaches(schemaPath(file, node.source?.value), target, seen)
	);
}
function cron(node) {
	const schedule = unwrap(node.arguments[1]);
	if (['hourly', 'daily', 'weekly', 'monthly'].includes(method(node)))
		return value(field(schedule, 'minuteUTC')) === 0;
	const fields = String(value(schedule)).trim().split(/\s+/);
	return method(node) === 'cron' && fields.length === 5 && /(^|,)0+(?:[-/,]|$)/.test(fields[0]);
}
const rule = (message, visitors) => ({
	create: (context) => visitors(context, (node) => context.report({ node, message }))
});
export default {
	'no-old-registered-function-syntax': rule(
		'Register a Convex function with {args, handler}.',
		(ctx, report) =>
			registration(ctx, (arg) => {
				if (/FunctionExpression$/.test(arg.type)) report(arg);
			})
	),
	'require-args-validator': rule(
		'Declare args validators on every Convex function.',
		(ctx, report) =>
			registration(ctx, (arg) => {
				if (
					(arg.type === 'ObjectExpression' || /FunctionExpression$/.test(arg.type)) &&
					!field(arg, 'args')
				)
					report(arg);
			})
	),
	'explicit-table-ids': rule('Pass the table name before the document ID.', (ctx, report) => ({
		CallExpression(node) {
			const arity = { get: 1, patch: 2, replace: 2, delete: 1 }[method(node)];
			if (arity === node.arguments.length && database(ctx, node.callee.object)) report(node);
		}
	})),
	'no-filter-in-query': rule('Use a Convex index to constrain the query.', (ctx, report) => ({
		CallExpression(node) {
			if (method(node) === 'filter' && query(ctx, node.callee.object)) report(node.callee.property);
		}
	})),
	'no-top-of-hour-crons': rule('Omit minuteUTC or schedule an off-peak minute.', (_, report) => ({
		CallExpression(node) {
			if (cron(node)) report(node);
		}
	})),
	'no-process-env': rule('Import env from _generated/server.', (ctx, report) => ({
		MemberExpression(node) {
			if (
				node.object.name === 'process' &&
				key(node.property) === 'env' &&
				!binding(ctx, node.object)
			)
				report(node);
		}
	})),
	'no-duplicate-indexes': rule(
		'Remove the index covered by another index on this table.',
		(ctx, report) => ({
			CallExpression(node) {
				const name = node.callee.name;
				if (
					name === 'defineTable' ||
					method(node) === 'defineTable' ||
					(name && binding(ctx, node.callee)?.imported?.name === 'defineTable')
				)
					redundant(node, report);
			}
		})
	),
	'no-schema-import-cycle': rule(
		'Move this schema reference out of module initialization.',
		(ctx, report) => ({
			ImportDeclaration(node) {
				if (node.importKind === 'type' || !/(^|\/)schema(\.[jt]s)?$/.test(node.source.value))
					return;
				if (!reaches(schemaPath(ctx.filename, node.source.value), ctx.filename)) return;
				for (const variable of ctx.sourceCode.getDeclaredVariables(node)) {
					for (const ref of variable.references) {
						if (
							ref.isValueReference &&
							!ctx.sourceCode
								.getAncestors(ref.identifier)
								.some((n) => /Function|TSTypeQuery/.test(n.type))
						)
							report(ref.identifier);
					}
				}
			}
		})
	)
};
