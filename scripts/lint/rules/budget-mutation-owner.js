import path from 'node:path';

const API_IMPORT = /(?:^|\/)_generated\/api(?:\.[cm]?[jt]s)?$/;

const BUDGET_PATH = ['budget', 'functions'];
const MODULE_DEPTH = BUDGET_PATH.length;

const keyName = (node, computed) => {
	if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
	return !computed && node.type === 'Identifier' ? node.name : undefined;
};

const propertyName = (node) => keyName(node.property, node.computed);

const findVariable = (scope, name) => {
	for (let current = scope; current; current = current.upper) {
		const variable = current.set.get(name);
		if (variable) return variable;
	}
	return undefined;
};

export default {
	meta: {
		type: 'problem',
		schema: [
			{
				type: 'object',
				properties: {
					owner: { type: 'string' },
					allowQueries: { type: 'array', items: { type: 'string' } }
				},
				required: ['owner', 'allowQueries'],
				additionalProperties: false
			}
		],
		messages: {
			useOwner:
				'Use BudgetMonth in {{owner}} instead of calling api.budget.functions.{{mutation}} directly, so optimistic projections, pending-edit queues, and undo history stay consistent.'
		}
	},
	create(context) {
		const [{ owner, allowQueries }] = context.options;
		if (path.resolve(context.filename) === path.resolve(context.cwd, owner)) return {};
		const allowed = new Set(allowQueries);
		const sourceCode = context.sourceCode;
		const depthOfAlias = new Map();
		const apiModuleAliases = new Set();

		const variableOf = (node) =>
			node.type === 'Identifier' ? findVariable(sourceCode.getScope(node), node.name) : undefined;

		const isApiModule = (node) => {
			const variable = variableOf(node);
			return variable !== undefined && apiModuleAliases.has(variable);
		};

		const depthOf = (node) => {
			if (node.type === 'Identifier') {
				const variable = variableOf(node);
				if (variable !== undefined) return depthOfAlias.get(variable);
				return node.name === 'api' ? 0 : undefined;
			}
			if (node.type !== 'MemberExpression') return undefined;
			if (isApiModule(node.object)) return propertyName(node) === 'api' ? 0 : undefined;
			const depth = depthOf(node.object);
			const onPath = depth < MODULE_DEPTH && propertyName(node) === BUDGET_PATH[depth];
			return onPath ? depth + 1 : undefined;
		};

		const isForbidden = (depth, key) => {
			if (key === undefined) return depth > 0;
			return depth === MODULE_DEPTH && !allowed.has(key);
		};

		const reportForbidden = (node, mutation) => {
			context.report({
				node,
				messageId: 'useOwner',
				data: { owner, mutation: mutation ?? '[computed]' }
			});
		};

		const checkPattern = (pattern, depth) => {
			if (pattern.type === 'AssignmentPattern') {
				checkPattern(pattern.left, depth);
				return;
			}
			if (pattern.type === 'Identifier') {
				const variable = variableOf(pattern);
				if (variable) depthOfAlias.set(variable, depth);
				return;
			}
			if (pattern.type !== 'ObjectPattern') return;
			for (const property of pattern.properties) {
				if (property.type !== 'Property') continue;
				const key = keyName(property.key, property.computed);
				if (isForbidden(depth, key)) reportForbidden(property, key);
				else if (depth < MODULE_DEPTH && key === BUDGET_PATH[depth]) {
					checkPattern(property.value, depth + 1);
				}
			}
		};

		return {
			ImportDeclaration(node) {
				if (node.importKind === 'type') return;
				if (typeof node.source.value !== 'string' || !API_IMPORT.test(node.source.value)) return;
				for (const specifier of node.specifiers) {
					if (specifier.type === 'ImportNamespaceSpecifier') {
						apiModuleAliases.add(variableOf(specifier.local));
					} else if (
						specifier.type === 'ImportSpecifier' &&
						specifier.importKind !== 'type' &&
						specifier.imported.type === 'Identifier' &&
						specifier.imported.name === 'api'
					) {
						depthOfAlias.set(variableOf(specifier.local), 0);
					}
				}
			},
			VariableDeclarator(node) {
				if (!node.init) return;
				const depth = depthOf(node.init);
				if (depth !== undefined) checkPattern(node.id, depth);
			},
			AssignmentExpression(node) {
				if (node.operator !== '=') return;
				const depth = depthOf(node.right);
				if (depth !== undefined) checkPattern(node.left, depth);
			},
			MemberExpression(node) {
				const depth = depthOf(node.object);
				if (depth === undefined) return;
				const mutation = propertyName(node);
				if (isForbidden(depth, mutation)) reportForbidden(node, mutation);
			}
		};
	}
};
