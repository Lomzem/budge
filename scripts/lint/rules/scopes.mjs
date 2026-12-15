function define(scope, id, node, type) {
	if (!id) return;
	if (id.type === 'Identifier') {
		scope.set.set(id.name, {
			name: id.name,
			defs: [{ type, node, parent: node.parent, name: id }],
			identifiers: [id],
			references: []
		});
	}
	if (id.type === 'AssignmentPattern') define(scope, id.left, node, type);
	if (id.type === 'RestElement') define(scope, id.argument, node, type);
	for (const part of id.elements ?? []) define(scope, part, node, type);
	for (const part of id.properties ?? []) define(scope, part.value ?? part, node, type);
}
function indexScope(node, scope) {
	const parent = node.parent;
	if (node.type === 'VariableDeclarator') define(scope, node.id, node, 'Variable');
	if (node.type.startsWith('Import')) define(scope, node.local, node, 'ImportBinding');
	if (node.type === 'FunctionDeclaration') define(scope, node.id, node, 'FunctionName');
	if (parent?.type === 'EachBlock' && (node === parent.expression || node === parent.fallback))
		return scope.upper;
	if (
		/Function|BlockStatement|EachBlock|SnippetBlock|Fragment|CatchClause|For(?:Of|In)?Statement/.test(
			node.type
		)
	) {
		scope = { set: new Map(), upper: scope };
		defineLocals(scope, node, parent);
	}
	return scope;
}
function defineLocals(scope, node, parent) {
	for (const arg of node.params ?? node.parameters ?? []) define(scope, arg, node, 'Parameter');
	define(scope, node.param, node, 'Parameter');
	define(scope, node.context, node, 'Variable');
	if (node.index) define(scope, { type: 'Identifier', name: node.index }, node, 'Variable');
	if (node === parent?.then) define(scope, parent.value, parent, 'Variable');
	if (node === parent?.catch) define(scope, parent.error, parent, 'Variable');
}
function read(id) {
	const parent = id.parent;
	if (parent.type.startsWith('Import') || parent.id === id || parent.left === id) return false;
	if (!parent.computed && (parent.property === id || parent.key === id)) return false;
	return true;
}
export function scopesOf(nodes) {
	const scopes = new WeakMap();
	const module = { set: new Map() };
	const instance = { set: new Map(), upper: module };
	for (const node of nodes) {
		const outer = node === node.parent?.module ? module : (scopes.get(node.parent) ?? instance);
		scopes.set(node, indexScope(node, outer));
	}
	function variableOf(id) {
		for (let scope = scopes.get(id); scope; scope = scope.upper) {
			const variable = scope.set.get(id.name);
			if (variable) return variable;
		}
	}
	for (const id of nodes) {
		if (id.type !== 'Identifier') continue;
		const variable = variableOf(id);
		if (!variable) continue;
		variable.references.push({
			identifier: id,
			init: variable.identifiers.includes(id),
			isRead: () => read(id),
			isWrite: () => id.parent?.left === id
		});
	}
	return { getScope: (node) => scopes.get(node), variableOf };
}
