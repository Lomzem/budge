import path from 'node:path';

const API_IMPORT = /(?:^|\/)_generated\/api(?:\.[cm]?[jt]s)?$/;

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
				'Use BudgetMonth in {{owner}} instead of calling api.budget.{{mutation}} directly, so optimistic projections, pending-edit queues, and undo history stay consistent.'
		}
	},
	create(context) {
		const [{ owner, allowQueries }] = context.options;
		if (path.resolve(context.filename) === path.resolve(context.cwd, owner)) return {};
		const allowed = new Set(allowQueries);
		const sourceCode = context.sourceCode;
		const apiAliases = new Set();
		const apiModuleAliases = new Set();
		const budgetAliases = new Set();

		const variableOf = (node) =>
			node.type === 'Identifier' ? findVariable(sourceCode.getScope(node), node.name) : undefined;

		const remember = (set, identifier) => {
			const variable = variableOf(identifier);
			if (variable) set.add(variable);
		};

		const isApiModule = (node) => {
			const variable = variableOf(node);
			return variable !== undefined && apiModuleAliases.has(variable);
		};

		const isApiRoot = (node) => {
			if (node.type === 'Identifier') {
				const variable = variableOf(node);
				if (variable !== undefined) return apiAliases.has(variable);
				return node.name === 'api';
			}
			return (
				node.type === 'MemberExpression' && isApiModule(node.object) && propertyName(node) === 'api'
			);
		};

		const isBudgetApi = (node) => {
			const variable = variableOf(node);
			if (variable !== undefined && budgetAliases.has(variable)) return true;
			return (
				node.type === 'MemberExpression' &&
				isApiRoot(node.object) &&
				propertyName(node) === 'budget'
			);
		};

		const kindOfSource = (source) => {
			if (isBudgetApi(source)) return 'budget';
			if (isApiRoot(source)) return 'api';
			return undefined;
		};

		const reportForbidden = (node, mutation) => {
			context.report({
				node,
				messageId: 'useOwner',
				data: { owner, mutation: mutation ?? '[computed]' }
			});
		};

		const checkPattern = (pattern, kind) => {
			if (pattern.type === 'AssignmentPattern') {
				checkPattern(pattern.left, kind);
				return;
			}
			if (pattern.type === 'Identifier') {
				remember(kind === 'api' ? apiAliases : budgetAliases, pattern);
				return;
			}
			if (pattern.type !== 'ObjectPattern') return;
			for (const property of pattern.properties) {
				if (property.type !== 'Property') continue;
				const key = keyName(property.key, property.computed);
				if (kind === 'api' && key === 'budget') checkPattern(property.value, 'budget');
				if (kind === 'budget' && (key === undefined || !allowed.has(key))) {
					reportForbidden(property, key);
				}
			}
		};

		return {
			ImportDeclaration(node) {
				if (node.importKind === 'type') return;
				if (typeof node.source.value !== 'string' || !API_IMPORT.test(node.source.value)) return;
				for (const specifier of node.specifiers) {
					if (specifier.type === 'ImportNamespaceSpecifier') {
						remember(apiModuleAliases, specifier.local);
					} else if (
						specifier.type === 'ImportSpecifier' &&
						specifier.importKind !== 'type' &&
						specifier.imported.type === 'Identifier' &&
						specifier.imported.name === 'api'
					) {
						remember(apiAliases, specifier.local);
					}
				}
			},
			VariableDeclarator(node) {
				if (!node.init) return;
				const kind = kindOfSource(node.init);
				if (kind) checkPattern(node.id, kind);
			},
			AssignmentExpression(node) {
				if (node.operator !== '=') return;
				const kind = kindOfSource(node.right);
				if (kind) checkPattern(node.left, kind);
			},
			MemberExpression(node) {
				if (!isBudgetApi(node.object)) return;
				const mutation = propertyName(node);
				if (mutation !== undefined && allowed.has(mutation)) return;
				reportForbidden(node, mutation);
			}
		};
	}
};
