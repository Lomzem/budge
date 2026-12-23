const LIMIT = 3;
const BLOCKS = new Set(['IfBlock', 'EachBlock', 'AwaitBlock', 'KeyBlock']);
const STATEMENTS = new Set([
	'IfStatement',
	'SwitchStatement',
	'TryStatement',
	'WithStatement',
	'ForStatement',
	'ForInStatement',
	'ForOfStatement',
	'WhileStatement',
	'DoWhileStatement'
]);
const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);

const isElseIf = (node) =>
	node.elseif === true || (node.type === 'IfStatement' && node.parent.alternate === node);

function depthOf(node, kinds, boundary) {
	let depth = 0;
	for (let at = node; at && !boundary.has(at.type); at = at.parent)
		if (kinds.has(at.type) && !isElseIf(at)) depth++;
	return depth;
}

export function templateDepth(nodes, report) {
	for (const node of nodes) {
		if (isElseIf(node)) continue;
		if (BLOCKS.has(node.type) && depthOf(node, BLOCKS, new Set()) > LIMIT)
			report(
				'local/template-depth',
				node.start,
				'Nest at most 3 template blocks. Move the inner markup to a top-level snippet or a component.'
			);
		if (STATEMENTS.has(node.type) && depthOf(node, STATEMENTS, FUNCTIONS) > LIMIT)
			report(
				'max-depth',
				node.start,
				'Nest at most 3 statements. Return early or extract a function.'
			);
	}
}
