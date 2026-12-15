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
function checkAccess(node, stores, mutable, warn) {
	const parent = node.parent;
	if (
		stores.has(node.name) &&
		[
			'ExpressionTag',
			'BinaryExpression',
			'UnaryExpression',
			'IfBlock',
			'LogicalExpression'
		].includes(parent.type)
	)
		warn('require-store-reactive-access', node, 'Use the $ prefix to read this store.');
	if (!mutable.has(node.name) || parent.object !== node) return;
	if (/^(?:set\w*|add|clear|delete|append|sort)$/.test(parent.property.name))
		warn('prefer-svelte-reactivity', node, 'Use the reactive class from svelte/reactivity.');
}
export function reactivity(nodes, file, warn) {
	const states = new Set(),
		stores = new Set(),
		mutable = new Set();
	for (const node of nodes) {
		if (node.type !== 'VariableDeclarator') continue;
		const name = node.init?.callee?.name;
		if (name === '$props') props(node, file, warn);
		if (name === '$state') states.add(node.id.name);
		if (['writable', 'readable', 'derived'].includes(name)) stores.add(node.id.name);
		if (node.init?.type === 'NewExpression' && /^(Date|Set|Map|URL|URLSearchParams)$/.test(name))
			mutable.add(node.id.name);
	}
	for (const node of nodes) {
		if (node.type === 'Identifier') checkAccess(node, stores, mutable, warn);
		if (node.type === 'CallExpression' && node.callee.name === '$effect')
			checkEffect(node, states, warn);
	}
}
