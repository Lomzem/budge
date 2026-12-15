import { compile } from 'svelte/compiler';
import { all } from 'known-css-properties';
import { attr, attrTexts } from './variants.mjs';

const known = new Set(all);
const shorthands =
	/^(background|border|font|margin|padding|flex|grid|transition|animation|outline|overflow|inset|list-style|text-decoration)$/;
export function styleDirectives(node, warn) {
	const seen = new Set();
	function add(name, at) {
		if (seen.has(name)) warn('no-dupe-style-properties', at, 'Set each style property once.');
		if (shorthands.test(name) && [...seen].some((prop) => prop.startsWith(name + '-')))
			warn(
				'no-shorthand-style-property-overrides',
				at,
				'Set shorthand properties before longhand values.'
			);
		seen.add(name);
	}
	for (const style of attrTexts(attr(node, 'style'))) {
		for (const match of style.matchAll(/(?:^|;)\s*([-\w]+)\s*:/g)) add(match[1], node);
	}
	for (const directive of node.attributes.filter((a) => a.type === 'StyleDirective')) {
		const { name } = directive;
		if (!known.has(name) && !name.startsWith('-'))
			warn('no-unknown-style-directive-property', directive, 'Use a known CSS property.');
		add(name, directive);
	}
}
export function unusedIgnores(source, file, comments, warn) {
	const ignores = comments.filter((c) => /^\s*svelte-ignore\b/.test(c.value ?? c.data));
	if (!ignores.length) return;
	const warnings = (text) =>
		compile(text, { filename: file, generate: false, runes: true }).warnings;
	const key = (w) => w.code + ':' + w.start?.character + ':' + w.end?.character;
	let active = new Set(warnings(source).map(key));
	for (const c of ignores.sort((a, b) => a.start - b.start)) {
		const disabled = source.slice(c.start, c.end).replace('svelte-ignore', 'unused-ignore');
		source = source.slice(0, c.start) + disabled + source.slice(c.end);
		const revealed = warnings(source);
		const suppressed = new Set(revealed.filter((w) => !active.has(key(w))).map((w) => w.code));
		active = new Set(revealed.map(key));
		const codes = (c.value ?? c.data)
			.trim()
			.slice('svelte-ignore'.length)
			.split('(')[0]
			.trim()
			.split(/,\s*/);
		for (const code of codes)
			if (!suppressed.delete(code))
				warn('svelte/no-unused-svelte-ignore', c.start, 'Remove the unused svelte-ignore ' + code);
	}
}
function props(node, file, warn) {
	const id = node.id;
	if (id.type !== 'ObjectPattern') return;
	const names = new Set(id.properties.map((p) => p.key?.name));
	const route = /\+(page|layout|error)\.svelte$/.exec(file)?.[1];
	if (route) {
		const valid = {
			page: ['data', 'form', 'params', 'snapshot'],
			layout: ['data', 'form', 'params', 'snapshot', 'children'],
			error: ['error']
		}[route];
		for (const prop of names)
			if (prop && !valid.includes(prop))
				warn('valid-prop-names-in-kit-pages', node, 'Use a SvelteKit route prop.');
	}
	if (id.properties.some((p) => p.type === 'RestElement')) return;
	for (const member of id.typeAnnotation?.typeAnnotation?.members ?? []) {
		if (member.key?.name && !names.has(member.key.name))
			warn('no-unused-props', member, 'Remove the unused prop.');
	}
}
function checkEffect(node, states, warn) {
	const fn = node.arguments[0];
	const statement = fn?.body?.body;
	if (statement?.length !== 1) return;
	const assignment = statement[0].expression;
	if (
		assignment?.operator === '=' &&
		states.has(assignment.left.name) &&
		assignment.right.type === 'Identifier'
	)
		warn('prefer-writable-derived', node, 'Use a writable $derived value.');
}
const factories = new Set(['writable', 'readable', 'derived']);
function storeFactory(callee, variableOf) {
	if (!callee) return false;
	const id = callee.object ?? callee;
	const def = variableOf(id)?.defs[0].node;
	if (!def) return factories.has(callee.name);
	if (def.parent.source?.value !== 'svelte/store') return false;
	if (def.type === 'ImportNamespaceSpecifier')
		return factories.has(callee.property?.name ?? callee.property?.value);
	return id === callee && factories.has(def.imported?.name);
}
const operand = new Set([
	'BinaryExpression',
	'UnaryExpression',
	'LogicalExpression',
	'UpdateExpression',
	'SpreadElement',
	'TemplateLiteral',
	'AwaitExpression',
	'SpreadAttribute',
	'ClassDirective',
	'OnDirective',
	'HtmlTag'
]);
function storeRead(node) {
	const parent = node.parent;
	if (operand.has(parent.type) || parent.test === node || parent.callee === node) return true;
	if (parent.type === 'ExpressionTag') return readsAttribute(parent.parent);
	if (parent.type === 'BindDirective')
		return parent.name === 'this' || parent.parent.type !== 'Component';
	if (parent.type === 'EachBlock' || parent.type === 'AwaitBlock')
		return parent.expression === node;
	if (parent.type === 'AssignmentExpression') return parent.operator !== '=';
	if (parent.type === 'ForOfStatement' || parent.type === 'ForInStatement')
		return parent.right === node;
	return (
		parent.discriminant === node || parent.tag === node || (parent.computed && parent.key === node)
	);
}
function readsAttribute(attr) {
	return (
		attr.type !== 'Attribute' ||
		attr.parent.type !== 'Component' ||
		attr.name.startsWith('--') ||
		attr.value.length > 1
	);
}
function storesIn(nodes, variableOf, warn) {
	const stores = new Set();
	for (const node of nodes) {
		if (node.type !== 'CallExpression' || !storeFactory(node.callee, variableOf)) continue;
		if (node.arguments.some((arg) => arg.async))
			warn('no-store-async', node, 'Keep store initialization synchronous.');
		const { parent } = node;
		if (parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier')
			stores.add(variableOf(parent.id));
	}
	return stores;
}
function checkAccess(node, stores, mutable, variableOf, warn) {
	const parent = node.parent;
	if (stores.has(variableOf(node)) && (node.type !== 'Identifier' || storeRead(node)))
		warn('require-store-reactive-access', node, 'Use the $ prefix to read this store.');
	if (!mutable.has(node.name) || parent.object !== node) return;
	if (/^(?:set\w*|add|clear|delete|append|sort)$/.test(parent.property.name))
		warn('prefer-svelte-reactivity', node, 'Use the reactive class from svelte/reactivity.');
}
function access(node) {
	return (
		['Identifier', 'UseDirective', 'AnimateDirective', 'TransitionDirective'].includes(node.type) ||
		(node.type === 'StyleDirective' && node.value === true)
	);
}
export function reactivity(nodes, file, warn, variableOf) {
	const states = new Set(),
		stores = storesIn(nodes, variableOf, warn),
		mutable = new Set();
	for (const node of nodes) {
		if (node.type !== 'VariableDeclarator') continue;
		const name = node.init?.callee?.name;
		if (name === '$props') props(node, file, warn);
		if (name === '$state') states.add(node.id.name);
		if (node.init?.type === 'NewExpression' && /^(Date|Set|Map|URL|URLSearchParams)$/.test(name))
			mutable.add(node.id.name);
	}
	for (const node of nodes) {
		if (access(node)) checkAccess(node, stores, mutable, variableOf, warn);
		if (node.type === 'CallExpression' && node.callee.name === '$effect')
			checkEffect(node, states, warn);
	}
}
