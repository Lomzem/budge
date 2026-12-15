import { scopesOf } from './scopes.mjs';
import { plugin } from '@shadcn/lint';
import { resolve } from 'node:path';

const rules = [
	'no-restyle',
	'no-raw-colors',
	'no-arbitrary-values',
	'no-inline-styles',
	'no-unknown-classes',
	'require-static-classes'
];
function nameOf(name) {
	const [first, ...rest] = name.split('.');
	return rest.reduce(
		(object, part) => ({
			type: 'SvelteMemberExpressionName',
			object,
			property: { type: 'SvelteName', name: part }
		}),
		{ type: 'SvelteName', name: first }
	);
}
function attribute(node) {
	const key = { ...nameOf(node.name ?? ''), start: node.start, end: node.end };
	if (node.type === 'ClassDirective')
		return {
			...node,
			type: 'SvelteDirective',
			kind: 'Class',
			key: { type: 'SvelteDirectiveKey', name: key, start: node.start, end: node.end }
		};
	if (node.type === 'StyleDirective')
		return {
			...node,
			type: 'SvelteStyleDirective',
			key: { type: 'SvelteDirectiveKey', name: key, start: node.start, end: node.end }
		};
	if (node.type === 'SpreadAttribute')
		return { ...node, type: 'SvelteSpreadAttribute', argument: node.expression };
	if (node.type !== 'Attribute') return node;
	const parts = node.value === true ? [] : [node.value].flat();
	const value = parts.map((part) =>
		part.type === 'Text'
			? { ...part, type: 'SvelteLiteral', value: part.data }
			: { ...part, type: 'SvelteMustacheTag' }
	);
	return { ...node, type: 'SvelteAttribute', key, value };
}
function adapt(node) {
	if (node.type !== 'Component' && node.type !== 'RegularElement') return node;
	const startTag = {
		type: 'SvelteStartTag',
		start: node.start,
		end: node.end,
		attributes: node.attributes.map(attribute)
	};
	return {
		type: 'SvelteElement',
		start: node.start,
		end: node.end,
		kind: node.type === 'Component' ? 'component' : 'html',
		name: nameOf(node.name),
		startTag,
		children: node.fragment.nodes
	};
}
function programOf(root, text, locate) {
	const nodes = [];
	const visit = (original, parent) => {
		const node = adapt(original);
		nodes.push(node);
		Object.defineProperty(node, 'parent', { value: parent, configurable: true });
		if (typeof node.start === 'number') {
			node.range = [node.start, node.end];
			node.loc ??= { start: locate(node.start), end: locate(node.end) };
		}
		for (const [key, child] of Object.entries(node)) {
			if (['loc', 'range', 'leadingComments', 'trailingComments'].includes(key)) continue;
			if (Array.isArray(child))
				node[key] = child.map((item) => (item?.type ? visit(item, node) : item));
			else if (typeof child?.type === 'string') node[key] = visit(child, node);
		}
		return node;
	};
	const program = visit(
		{
			type: 'Program',
			start: 0,
			end: text.length,
			body: [
				...(root.module?.content.body ?? []),
				...(root.instance?.content.body ?? []),
				...root.fragment.nodes
			]
		},
		null
	);
	return { program, nodes };
}
export function lintStyle(root, text, file, locate, report) {
	const { program, nodes } = programOf(root, text, locate);
	const sourceCode = {
		text,
		ast: program,
		parserServices: { isSvelte: true },
		getText: (n) => text.slice(n.start, n.end),
		getScope: scopesOf(nodes).getScope
	};
	const visitors = rules.map((name) => {
		const rule = plugin.rules[name];
		const context = {
			filename: resolve(file),
			cwd: process.cwd(),
			options: [],
			settings: {},
			sourceCode,
			getFilename() {
				return this.filename;
			},
			report({ node, loc, messageId, message, data }) {
				const reason =
					message ??
					rule.meta.messages[messageId].replace(
						/\{\{\s*(\w+)\s*\}\}/g,
						(_, key) => data?.[key] ?? key
					);
				report('shadcn/' + name, loc?.start ?? node.loc.start, reason);
			}
		};
		return rule.create(context);
	});
	for (const node of nodes) for (const visitor of visitors) visitor[node.type]?.(node);
	for (const visitor of visitors) visitor['Program:exit']?.(program);
}
