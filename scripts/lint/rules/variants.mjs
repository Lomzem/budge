const inline = new Set([
	'a',
	'abbr',
	'b',
	'code',
	'em',
	'i',
	'kbd',
	'mark',
	'small',
	'span',
	'strong',
	'time'
]);
const maxCombinations = 64;
const longest = (variants) =>
	variants.reduce((a, b) => (a.split(/\s+/).length >= b.split(/\s+/).length ? a : b), '');
export function join(parts, separator = '') {
	if (parts.reduce((size, v) => size * v.length, 1) > maxCombinations) {
		const base = parts.map((v) => v[0]);
		return [
			parts.map(longest).join(separator),
			...parts.flatMap((variants, i) => variants.map((v) => base.with(i, v).join(separator)))
		];
	}
	return [
		...new Set(
			parts.reduce(
				(acc, values) => acc.flatMap((left) => values.map((right) => left + separator + right)),
				['']
			)
		)
	];
}
export function variants(node, bindings, seen = new Set()) {
	if (!node) return [''];
	const next = (part) => variants(part, bindings, seen);
	switch (node.type) {
		case 'Text':
			return [node.data];
		case 'ExpressionTag':
			return next(node.expression);
		case 'Literal':
			return [String(node.value ?? '')];
		case 'TemplateLiteral':
			return join(
				node.quasis.flatMap((q, i) => [[q.value.cooked ?? q.value.raw], next(node.expressions[i])])
			);
		case 'ConditionalExpression':
			return choices(bindings, node.test, next(node.consequent), next(node.alternate));
		case 'LogicalExpression':
			if (node.operator === '&&') return choices(bindings, node.left, next(node.right), ['']);
			return [...next(node.left), ...next(node.right)];
		case 'BinaryExpression':
			if (node.operator === '+') return join([next(node.left), next(node.right)]);
			break;
	}
	if (['TSAsExpression', 'TSSatisfiesExpression'].includes(node.type)) return next(node.expression);
	if (!bindings) return ['X'];
	return resolveVariants(node, bindings, seen);
}
function choices(bindings, expr, yes, no) {
	const test = bindings?.test?.(expr);
	if (test === undefined) return [...yes, ...no];
	return test ? yes : no;
}
function resolveVariants(node, bindings, seen) {
	if (bindings.expression) return [bindings.expression(node)];
	const parts = (list) =>
		join(
			list.map((n) => variants(n, bindings, seen)),
			' '
		);
	if (node.type === 'Identifier' && bindings.values.has(node.name) && !seen.has(node.name))
		return variants(bindings.values.get(node.name), bindings, new Set([...seen, node.name]));
	if (node.type === 'CallExpression' && ['cn', 'clsx'].includes(node.callee.name))
		return parts(node.arguments);
	if (node.type === 'ArrayExpression') return parts(node.elements);
	if (node.type === 'ObjectExpression')
		return [
			node.properties
				.filter((p) => bindings.test?.(p.value) !== false)
				.map((p) => p.key?.value ?? p.key?.name)
				.join(' ')
		];
	return [''];
}
export const attr = (node, name) =>
	node.attributes?.find((a) => a.type === 'Attribute' && a.name === name);
export const attrTexts = (attribute, bindings) =>
	attribute && attribute.value !== true
		? join([attribute.value].flat().map((v) => variants(v, bindings)))
		: [];
function operand(node) {
	if (node?.type === 'ChainExpression') return operand(node.expression);
	if (node?.type === 'Identifier') return node.name;
	if (node?.type === 'Literal' && !node.regex && !node.bigint) return JSON.stringify(node.value);
	if (node?.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') {
		const object = operand(node.object);
		if (object !== undefined) return object + (node.optional ? '?.' : '.') + node.property.name;
	}
}
function equality(node, decide) {
	if (!['===', '!==', '==', '!='].includes(node.operator)) return;
	const left = operand(node.left);
	const right = operand(node.right);
	if (left === undefined || right === undefined) return;
	const equal = decide([left, right].sort().join(node.operator.replace('!', '=')));
	if (equal !== undefined) return node.operator.startsWith('!') ? !equal : equal;
}
function logical(node, decide) {
	if (node.operator !== '&&' && node.operator !== '||') return;
	const values = [condition(node.left, decide), condition(node.right, decide)];
	const decisive = node.operator === '||';
	if (values.includes(decisive)) return decisive;
	if (!values.includes(undefined)) return !decisive;
}
function condition(node, decide) {
	if (!node) return;
	if (node.type === 'Literal') return Boolean(node.value);
	if (node.type === 'BinaryExpression') return equality(node, decide);
	if (node.type === 'LogicalExpression') return logical(node, decide);
	if (node.operator === '!') {
		const value = condition(node.argument, decide);
		if (value !== undefined) return !value;
	}
	const key = operand(node);
	if (key !== undefined) return decide(key);
}
export function classes(node, bindings) {
	const directives = node.attributes.filter((a) => a.type === 'ClassDirective');
	const attribute = attr(node, 'class');
	const values = correlated((test) => {
		const suffix = directives
			.filter((a) => test(a.expression) !== false)
			.map((a) => a.name)
			.join(' ');
		const values = attrTexts(attribute, { values: bindings, test });
		return (values.length ? values : ['']).map((v) => (v + ' ' + suffix).trim());
	});
	return [...new Set(values)].map((v) => v.split(/\s+/).map((c) => c.split(/:(?![^[]*\])/).at(-1)));
}
export function correlated(render) {
	const seen = new Set(),
		shared = new Set();
	const evaluate = (decide) => render((expr) => condition(expr, decide));
	const values = evaluate((key) => {
		if (seen.has(key)) shared.add(key);
		seen.add(key);
	});
	if (!shared.size) return values;
	const keys = [...shared].slice(0, Math.log2(maxCombinations));
	return Array.from({ length: 2 ** keys.length }, (_, mask) =>
		evaluate((key) => {
			const index = keys.indexOf(key);
			if (index >= 0) return Boolean(mask & (1 << index));
		})
	).flat();
}
export function visibleText(nodes, bindings) {
	return join(nodes.map((node) => visible(node, bindings)));
}
function visible(node, bindings) {
	if (node.type === 'Text' || node.type === 'ExpressionTag') return variants(node, bindings);
	if (node.type === 'RegularElement' && inline.has(node.name))
		return visibleText(node.fragment.nodes, bindings);
	if (node.type === 'IfBlock')
		return choices(
			bindings,
			node.test,
			visibleText(node.consequent.nodes, bindings),
			visibleText(node.alternate?.nodes ?? [], bindings)
		);
	if (node.type === 'Comment' || node.type === 'ConstTag') return [''];
	return [' '];
}
export function runs(fragment, check) {
	let run = [];
	function flush() {
		if (!run.length) return;
		const first = run.find((n) => n.type !== 'Text' || n.data.trim());
		if (first)
			check(
				visibleText(run),
				first.start +
					(first.type === 'Text' ? first.data.length - first.data.trimStart().length : 0)
			);
		run = [];
	}
	for (const node of fragment.nodes) {
		if (
			node.type === 'Text' ||
			node.type === 'ExpressionTag' ||
			(node.type === 'RegularElement' && inline.has(node.name))
		)
			run.push(node);
		else flush();
	}
	flush();
}
export const inlineElement = (node) => node?.type === 'RegularElement' && inline.has(node.name);
