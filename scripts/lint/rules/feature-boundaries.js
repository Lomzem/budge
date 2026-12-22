import path from 'node:path';

const FEATURE = /^src\/lib\/features\/([^/]+)(?:\/(.+))?$/;
const DOMAIN = /^src\/lib\/(?:features\/[^/]+|shared)\/domain(?:\/|$)/;
const INDEX = /^index(?:\.[jt]s)?$/;

const featureOf = (file) => FEATURE.exec(file)?.[1];

const targetOf = (file, source) => {
	if (/^\$lib(?:\/|$)/.test(source)) return path.posix.normalize('src/lib' + source.slice(4));
	if (!/^\.{1,2}(?:\/|$)/.test(source)) return undefined;
	return path.posix.join(path.posix.dirname(file), source);
};

const violation = (file, target) => {
	if (!target.startsWith('src/lib/') || DOMAIN.test(target)) return undefined;
	if (!file.startsWith('src/') || DOMAIN.test(file)) return 'domainOnly';
	const [, feature, inside] = FEATURE.exec(target) ?? [];
	if (feature === undefined || feature === featureOf(file)) return undefined;
	if (file.startsWith('src/lib/') && featureOf(file) === undefined) return 'sharedOnly';
	return inside === undefined || INDEX.test(inside) ? undefined : 'privateFile';
};

export default {
	meta: {
		type: 'problem',
		schema: [],
		messages: {
			privateFile:
				'`{{target}}` is private to its feature. Import from $lib/features/{{feature}} for UI and controllers, or $lib/features/{{feature}}/domain for pure logic.',
			sharedOnly:
				'Shared code serves every feature. Move this file into the {{feature}} feature, or pass in what it needs.',
			domainOnly:
				'`{{target}}` is browser code. Import pure logic from src/lib/shared/domain or a feature domain directory.'
		}
	},
	create(context) {
		const file = path.relative(context.cwd, context.filename).replaceAll('\\', '/');
		const inspect = (node, source) => {
			if (typeof source?.value !== 'string') return;
			const target = targetOf(file, source.value);
			const messageId = target && violation(file, target);
			if (messageId)
				context.report({
					node,
					messageId,
					data: { target, feature: featureOf(target) ?? '<name>' }
				});
		};
		return {
			ImportDeclaration: (node) => inspect(node, node.source),
			ExportNamedDeclaration: (node) => inspect(node, node.source),
			ExportAllDeclaration: (node) => inspect(node, node.source),
			ImportExpression: (node) => inspect(node, node.source),
			TSImportType: (node) => inspect(node, node.source ?? node.argument?.literal ?? node.argument)
		};
	}
};
