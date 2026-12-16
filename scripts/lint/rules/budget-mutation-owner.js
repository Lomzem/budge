import path from 'node:path';

const keyName = (node, computed) => {
	if (!computed) return node.type === 'Identifier' ? node.name : undefined;
	return node.type === 'Literal' ? node.value : undefined;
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
					mutations: { type: 'array', items: { type: 'string' }, minItems: 1 }
				},
				required: ['owner', 'mutations'],
				additionalProperties: false
			}
		],
		messages: {
			useOwner:
				'Use BudgetMonth in {{owner}} instead of calling api.budget.{{mutation}} directly, so optimistic projections, pending-edit queues, and undo history stay consistent.'
		}
	},
	create(context) {
		const [{ owner, mutations }] = context.options;
		if (path.resolve(context.filename) === path.resolve(context.cwd, owner)) return {};
		const restricted = new Set(mutations);
		const sourceCode = context.sourceCode;
		const budgetAliases = new Set();

		const isBudgetAlias = (node) => {
			if (node.type !== 'Identifier') return false;
			const variable = findVariable(sourceCode.getScope(node), node.name);
			return variable !== undefined && budgetAliases.has(variable);
		};

		const isBudgetApi = (node) =>
			isBudgetAlias(node) ||
			(node.type === 'MemberExpression' &&
				node.object.type === 'Identifier' &&
				node.object.name === 'api' &&
				propertyName(node) === 'budget');

		const rememberBudget = (identifier) => {
			const variable = findVariable(sourceCode.getScope(identifier), identifier.name);
			if (variable) budgetAliases.add(variable);
		};

		const checkPattern = (pattern, source) => {
			if (pattern.type === 'Identifier' && isBudgetApi(source)) {
				rememberBudget(pattern);
				return;
			}
			if (pattern.type !== 'ObjectPattern') return;
			const isApiObject = source.type === 'Identifier' && source.name === 'api';
			const isBudgetObject = isBudgetApi(source);
			for (const property of pattern.properties) {
				if (property.type !== 'Property') continue;
				const key = keyName(property.key, property.computed);
				if (isApiObject && key === 'budget' && property.value.type === 'Identifier')
					rememberBudget(property.value);
				if (isBudgetObject && restricted.has(key))
					context.report({ node: property, messageId: 'useOwner', data: { owner, mutation: key } });
			}
		};

		return {
			VariableDeclarator(node) {
				if (node.init) checkPattern(node.id, node.init);
			},
			AssignmentExpression(node) {
				if (node.operator === '=') checkPattern(node.left, node.right);
			},
			MemberExpression(node) {
				const mutation = propertyName(node);
				if (!restricted.has(mutation) || !isBudgetApi(node.object)) return;
				context.report({ node, messageId: 'useOwner', data: { owner, mutation } });
			}
		};
	}
};
