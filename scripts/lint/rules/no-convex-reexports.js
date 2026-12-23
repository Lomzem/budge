import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseSync } from 'oxc-parser';

const REGISTRAR = /^(?:query|mutation|action|internalQuery|internalMutation|internalAction)$/;

const nameOf = (node) => node?.name ?? node?.value;

const modulePath = (file, source) => {
	if (typeof source !== 'string' || !source.startsWith('.')) return undefined;
	const base = resolve(dirname(file), source).replace(/\.[cm]?[jt]s$/, '');
	return [`${base}.ts`, `${base}.js`, `${base}/index.ts`, `${base}/index.js`].find((path) =>
		statSync(path, { throwIfNoEntry: false })?.isFile()
	);
};

const registrationsIn = (declaration) =>
	(declaration?.declarations ?? [])
		.filter(({ init }) => init?.type === 'CallExpression' && REGISTRAR.test(init.callee.name ?? ''))
		.map(({ id }) => id.name);

const reexportsIn = (node, file, seen) => {
	const registered = registeredExports(modulePath(file, node.source?.value), seen);
	if (node.type === 'ExportAllDeclaration') return node.exported ? [] : [...registered];
	return node.specifiers
		.filter(({ local }) => registered.has(nameOf(local)))
		.map(({ exported }) => nameOf(exported));
};

const registeredExports = (file, seen = new Set()) => {
	const names = new Set();
	if (file === undefined || seen.has(file)) return names;
	seen.add(file);
	for (const node of parseSync(file, readFileSync(file, 'utf8')).program.body) {
		if (!/^Export(?:Named|All)Declaration$/.test(node.type)) continue;
		const found = node.source ? reexportsIn(node, file, seen) : registrationsIn(node.declaration);
		for (const name of found) names.add(name);
	}
	return names;
};

export default {
	meta: {
		type: 'problem',
		schema: [],
		messages: {
			duplicateEndpoint:
				'Convex would deploy `{{name}}` a second time under this module. Call it through `api` or `internal`, or export the helper it wraps.'
		}
	},
	create(context) {
		const file = context.filename;
		const imported = new Map();
		const namespaces = new Map();

		const report = (node, name) => {
			context.report({ node, messageId: 'duplicateEndpoint', data: { name } });
		};

		const reportImported = (node) => {
			if (node?.type === 'Identifier' && imported.has(node.name)) {
				report(node, imported.get(node.name));
			}
			if (node?.type !== 'MemberExpression') return;
			const name = nameOf(node.property);
			if (namespaces.get(node.object.name)?.has(name)) report(node, name);
		};

		return {
			ImportDeclaration(node) {
				if (node.importKind === 'type') return;
				const registered = registeredExports(modulePath(file, node.source.value));
				for (const specifier of node.specifiers) {
					if (specifier.type === 'ImportNamespaceSpecifier') {
						namespaces.set(specifier.local.name, registered);
						continue;
					}
					const name = nameOf(specifier.imported);
					if (registered.has(name)) imported.set(specifier.local.name, name);
				}
			},
			ExportAllDeclaration(node) {
				if (node.exportKind === 'type' || node.exported) return;
				const registered = registeredExports(modulePath(file, node.source.value));
				if (registered.size > 0) report(node, [...registered].join('`, `'));
			},
			ExportNamedDeclaration(node) {
				if (node.exportKind === 'type') return;
				if (node.source) {
					const registered = registeredExports(modulePath(file, node.source.value));
					for (const { local } of node.specifiers) {
						if (registered.has(nameOf(local))) report(local, nameOf(local));
					}
					return;
				}
				for (const { local } of node.specifiers) reportImported(local);
				for (const { init } of node.declaration?.declarations ?? []) reportImported(init);
			},
			ExportDefaultDeclaration(node) {
				reportImported(node.declaration);
			}
		};
	}
};
