import globals from 'globals';
import { DIRECTIVE, BANNED_COPY, proseIn } from './policy.ts';
import ownedWrites from './rules/owned-writes.js';
import noEffectDefects from './rules/no-effect-defects.js';
import shellQueries from './rules/shell-queries.js';
import budgetMutationOwner from './rules/budget-mutation-owner.js';
import featureBoundaries from './rules/feature-boundaries.js';
import noSvelteEffect from './rules/no-svelte-effect.js';
import noConvexReexports from './rules/no-convex-reexports.js';
import convex from './rules/convex.mjs';
const browser = new Set([
	...Object.keys(globals.browser).filter(
		(name) => !(name in globals.node || name in globals.es2025)
	),
	'localStorage',
	'sessionStorage',
	'navigator',
	'location'
]);
const imports = (check) => ({
	create(context) {
		function inspect(node) {
			const source = node.source?.value;
			if (!source) return;
			const names = node.specifiers?.map((spec) => spec.imported?.name ?? spec.local?.name) ?? [];
			const namespace =
				node.type === 'ExportAllDeclaration' ||
				node.specifiers?.some((spec) => spec.type === 'ImportNamespaceSpecifier');
			const message = check(source, (name) => namespace || names.includes(name), context.filename);
			if (message) context.report({ node, message });
		}
		return {
			ImportDeclaration: inspect,
			ExportNamedDeclaration: inspect,
			ExportAllDeclaration: inspect
		};
	}
});
const journeys = /\/e2e\/journeys\//;
const e2e = imports((source, has, file) => {
	if (journeys.test(file)) {
		if (source === '../test' || (source === '@playwright/test' && has('test')))
			return 'A journey also runs outside Playwright Test. Use its context for steps.';
	} else if (/\.(test|spec)\.ts$/.test(file) && source === '@playwright/test')
		return "Import `test` from './test', which reloads a seed fixture before every test.";
});
const domain = imports((source) => {
	if (
		/(^|\/)(?:convex(?:-test)?|@convex-dev|@sveltejs|svelte|\$convex|\$app|\$env|\$service-worker)(?:\/|$)|\.svelte(?:\.[jt]s)?$/.test(
			source
		)
	)
		return 'Keep the domain independent of Convex, Svelte and SvelteKit.';
});
function copyOwner(owner) {
	const parent = owner.parent;
	return !(
		parent.key === owner ||
		parent.property === owner ||
		parent.source === owner ||
		parent.type === 'TSExternalModuleReference' ||
		['cn', 'clsx'].includes(parent.callee?.name)
	);
}
function strings(context, inspect) {
	function check(node, text, owner) {
		if (copyOwner(owner)) inspect(node, text);
	}
	return {
		Literal(node) {
			if (typeof node.value === 'string') check(node, node.value, node);
		},
		TemplateElement(node) {
			check(node, node.value.cooked ?? node.value.raw, node.parent);
		}
	};
}
export default {
	meta: { name: 'local' },
	rules: {
		...convex,
		'owned-writes': ownedWrites,
		'no-effect-defects': noEffectDefects,
		'shell-queries': shellQueries,
		'budget-mutation-owner': budgetMutationOwner,
		'feature-boundaries': featureBoundaries,
		'no-convex-reexports': noConvexReexports,
		'no-svelte-effect': noSvelteEffect,
		'banned-copy': {
			create: (context) =>
				strings(context, (node, text) => {
					for (const { regex, why, instead } of BANNED_COPY)
						for (const [match] of text.matchAll(regex))
							context.report({ node, message: `"${match}" ${why} ${instead}` });
				})
		},
		'no-ui-prose': {
			create(context) {
				const { Literal } = strings(context, inspect);
				function inspect(node, text) {
					const found = proseIn(text);
					if (found)
						context.report({ node, message: `${found} Use a label, a value or an action.` });
				}
				return {
					Literal,
					TemplateLiteral(node) {
						const text = node.quasis.map((q) => q.value.cooked ?? q.value.raw).join('X');
						if (copyOwner(node)) inspect(node, text);
					}
				};
			}
		},
		'no-comments': {
			create: (context) => ({
				Program() {
					for (const comment of context.sourceCode.getAllComments())
						if (!DIRECTIVE.test(comment.value.trim()))
							context.report({
								loc: comment.loc ?? context.sourceCode.getLoc(comment),
								message: 'Move this fact into code or a test name, or delete it.'
							});
				}
			})
		},
		'no-try-catch': {
			create: (context) => ({
				TryStatement(node) {
					context.report({
						node,
						message:
							'Return a result with Result.try, handle the rejected promise, or clean up with withCleanup.'
					});
				}
			})
		},
		'result-errors': {
			create: (context) => ({
				ThrowStatement(node) {
					if (
						!context.filename.includes('/convex/') ||
						node.argument.callee?.name !== 'publicError'
					)
						context.report({
							node,
							message: 'Return a result or use Effect. Only Convex may throw publicError.'
						});
				}
			})
		},
		'derived-imports': imports((source, has) => {
			const name = source
				.replace(/\.[cm]?[jt]s$/, '')
				.split('/')
				.at(-1);
			if (
				name === 'totals' &&
				['countTransaction', 'countTransactions', 'lineCounted', 'rebuildTotals'].some(has)
			)
				return 'Call an operation in convex/transactions/ledger.ts to maintain derived fields and totals.';
		}),
		'keep-in-url': imports(
			(source, has) =>
				source === '$app/navigation' &&
				(has('pushState') || has('replaceState')) &&
				'Write view state with keepInUrl from $lib/shared/keepInUrl.'
		),
		'dialog-attempt': imports(
			(source, has, file) =>
				/(?:^|\/)shared\/attempt(?:\.[jt]s)?$/.test(source) &&
				/(-dialog|\/accounts\/starting-balance-step|\/shell\/(?:bank-connections|held-accounts))\.svelte$/.test(
					file
				) &&
				'Use DialogSession.run so a late result cannot reach a newer dialog.'
		),
		domain: {
			create: (context) => ({
				...domain.create(context),
				'Program:exit'(node) {
					for (const reference of context.sourceCode.getScope(node).through)
						if (browser.has(reference.identifier.name))
							context.report({
								node: reference.identifier,
								message: 'Keep browser APIs out of domain code.'
							});
				}
			})
		},
		'e2e-imports': {
			create: (context) => ({
				...e2e.create(context),
				CallExpression(node) {
					if (
						journeys.test(context.filename) &&
						!context.filename.endsWith('/journey.ts') &&
						node.callee.property?.name === 'reload'
					)
						context.report({
							node,
							message: 'Use reloadOnceSaved(page) to wait for pending writes.'
						});
				}
			})
		}
	}
};
