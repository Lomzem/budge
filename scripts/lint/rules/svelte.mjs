import local from '../oxlint-plugin.mjs';
import { scopesOf } from './scopes.mjs';
import { reactivity, styleDirectives, unusedIgnores } from './reactivity.mjs';
import { parse } from 'svelte/compiler';
import { parseSync } from 'oxc-parser';
import { BUDGET_MUTATION_OWNER, DIRECTIVE, GENERATED_UI_PATHS, GUARDED_RULES } from '../policy.ts';
import { templateDepth } from './depth.mjs';
import { reachesSvelteEffect, NO_SVELTE_EFFECT } from './no-svelte-effect.js';
import { lintStyle } from './shadcn.mjs';
import { template } from './template.mjs';
import { attr, attrTexts } from './variants.mjs';
const today = new Date().toISOString().slice(0, 10);
const exception =
	/^oxlint-disable-next-line (\S+) -- (\S.*); expires (\d{4}-\d{2}-\d{2}); approved by (\S.*)$/;
const isConfig = /^(?:ox|es)lint(?:\s|-|$)/;
function checkComment(comment, locate, report, allowed) {
	const text = (comment.data ?? comment.value).trim();
	if (!DIRECTIVE.test(text))
		report(
			'local/no-comments',
			comment.start,
			'Move this fact into code or a test name, or delete it.'
		);
	if (!isConfig.test(text)) return;
	const match = exception.exec(text);
	const date = match?.[3];
	if (
		!match ||
		!GUARDED_RULES.has(match[1]) ||
		date <= today ||
		new Date(date).toJSON()?.slice(0, 10) !== date ||
		locate(comment.start).line !== locate(comment.end).line
	) {
		report(
			'local/exception-terms',
			comment.start,
			'Use oxlint-disable-next-line for one guarded rule with -- reason; expires YYYY-MM-DD; approved by owner.'
		);
		return;
	}
	allowed.set(match[1] + ':' + (locate(comment.end).line + 1), comment.start);
}
function walk(node, nodes, parent) {
	if (!node?.type) return;
	Object.defineProperty(node, 'parent', { value: parent, configurable: true });
	nodes.push(node);
	for (const [key, child] of Object.entries(node)) {
		if (['comments', 'leadingComments', 'trailingComments', 'loc', 'metadata'].includes(key))
			continue;
		if (Array.isArray(child)) for (const item of child) walk(item, nodes, node);
		else if (child?.type) walk(child, nodes, node);
	}
}
function identifiers(node) {
	const all = [];
	walk(node, all, node?.parent);
	return all.filter((n) => n.type === 'Identifier' && n.parent?.property !== n).map((n) => n.name);
}
function checkEach(node, warn) {
	if (!node.key) return warn('require-each-key', node, 'Key each block by a stable item ID.');
	const local = new Set([...identifiers(node.context), node.index]);
	if (!identifiers(node.key).some((name) => local.has(name)))
		warn('valid-each-key', node.key, 'Use a value bound by this each block.');
}
function checkElement(node, warn) {
	if (['head', 'body', 'window', 'document', 'element', 'options'].includes(node.name))
		warn('no-raw-special-elements', node, 'Use svelte:' + node.name + '.');
	const href = attr(node, 'href');
	if (node.name === 'a' && attrTexts(href).some((t) => /^(?:\/(?!\/)|\.\.?\/)/.test(t)))
		warn('no-navigation-without-resolve', href, 'Use resolve from $app/paths.');
	checkAttributes(node, warn);
	styleDirectives(node, warn);
}
function checkAttributes(node, warn) {
	const seen = new Set();
	for (const a of node.attributes) {
		const id = a.type + ':' + a.name;
		if (seen.has(id) && a.type === 'UseDirective')
			warn('no-dupe-use-directives', a, 'Use each action once.');
		if (seen.has(id) && a.type === 'OnDirective')
			warn('no-dupe-on-directives', a, 'Use one event handler.');
		seen.add(id);
		if (
			a.type === 'Attribute' &&
			/^on\w+/.test(a.name) &&
			['Literal', 'ObjectExpression', 'ArrayExpression'].includes(a.value.expression?.type)
		)
			warn('no-not-function-handler', a, 'Pass a function as the event handler.');
	}
	const children = node.fragment.nodes.filter((n) => n.type !== 'Text' || n.data.trim());
	if (
		children.length === 1 &&
		children[0].type === 'SnippetBlock' &&
		children[0].expression.name === 'children' &&
		!children[0].parameters.length
	)
		warn(
			'no-useless-children-snippet',
			children[0],
			'Put children directly inside this component.'
		);
}
function checkScript(node, warn, file) {
	const name = node.callee?.name;
	if (name === '$inspect' || node.callee?.object?.name === '$inspect')
		warn('no-inspect', node, 'Remove $inspect.');
	if (name === 'goto' && /^\//.test(node.arguments[0]?.value))
		warn('no-navigation-without-resolve', node, 'Use goto(resolve(path)).');
	if (name === 'createEventDispatcher' && !node.typeArguments && !node.typeParameters)
		warn('require-event-dispatcher-types', node, 'Declare the events type.');
	checkReactive(node, warn, name);
	checkModule(node, warn, file);
}
function checkReactive(node, warn, name) {
	if (
		name === '$state' &&
		/^Svelte(?:Map|Date|Set|URL|URLSearchParams)$/.test(node.arguments[0]?.callee?.name)
	)
		warn('no-unnecessary-state-wrap', node, 'Use the reactive class directly.');
}
function checkModule(node, warn, file) {
	if (node.source?.value?.startsWith('svelte/internal'))
		warn('no-svelte-internal', node, 'Use the public Svelte API.');
	if (
		/\+(page|layout)\.svelte$/.test(file) &&
		node.type === 'ExportNamedDeclaration' &&
		node.declaration?.declarations?.some((d) => d.id.name === 'load')
	)
		warn(
			'no-export-load-in-svelte-module-in-kit-pages',
			node,
			'Export load from the route module.'
		);
}
function checkExpression(node, warn) {
	if (node.parent.type !== 'Fragment') return;
	const expression = node.expression;
	if (expression.type === 'ObjectExpression')
		warn('no-object-in-text-mustaches', node, 'Render a value from the object.');
	if (typeof expression.value === 'string' && !expression.value.includes('{'))
		warn('no-useless-mustaches', node, 'Use plain text.');
}
const formatMessage = (text, data) =>
	data ? text.replace(/\{\{(\w+)\}\}/g, (_, key) => String(data[key] ?? '')) : text;

function expressionRules(nodes, start, file, scopes, report) {
	const sourceCode = {
		getScope: scopes.getScope,
		getDeclaredVariables: (node) => [scopes.variableOf(node.local ?? node.id)],
		getAncestors(node) {
			const parents = [];
			for (let p = node.parent; p; p = p.parent) parents.push(p);
			return parents.reverse();
		}
	};
	let inTemplate = false;
	const entries = [
		['no-try-catch', []],
		['result-errors', []],
		['no-effect-defects', []],
		['budget-mutation-owner', [BUDGET_MUTATION_OWNER]]
	];
	const visitors = entries.map(([name, options]) => {
		const rule = local.rules[name];
		return rule.create({
			filename: file,
			cwd: process.cwd(),
			sourceCode,
			options,
			report({ node, message, messageId, data }) {
				if (inTemplate)
					report(
						'local/' + name,
						node.start,
						formatMessage(message ?? rule.meta.messages[messageId], data)
					);
			}
		});
	});
	for (const [index, node] of nodes.entries()) {
		inTemplate = index >= start;
		if (
			inTemplate &&
			node.type === 'ConditionalExpression' &&
			(node.consequent.type === 'ConditionalExpression' ||
				node.alternate.type === 'ConditionalExpression')
		)
			report('no-nested-ternary', node.start, 'Use an if block instead of a nested ternary.');
		if (inTemplate && node.type === 'TSAnyKeyword')
			report(
				'typescript/no-explicit-any',
				node.start,
				'Use a specific type or unknown instead of any.'
			);
		for (const visitor of visitors) visitor[node.type]?.(node);
	}
}
function syntax(nodes, source, file, report, templateStart) {
	const warn = (id, node, message) => report('svelte/' + id, node.start, message);
	const scopes = scopesOf(nodes);
	if (templateStart !== undefined) expressionRules(nodes, templateStart, file, scopes, report);
	reactivity(nodes, file, warn, scopes.variableOf);
	const dom = new Set(
		nodes
			.filter((n) => n.type === 'BindDirective' && n.name === 'this')
			.map((n) => n.expression.name)
	);
	for (const node of nodes) {
		if (reachesSvelteEffect(node)) report('local/no-svelte-effect', node.start, NO_SVELTE_EFFECT);
		switch (node.type) {
			case 'EachBlock':
				checkEach(node, warn);
				break;
			case 'RegularElement':
			case 'Component':
				checkElement(node, warn);
				break;
			case 'DebugTag':
				warn('no-at-debug-tags', node, 'Remove the debug tag.');
				break;
			case 'HtmlTag':
				warn('no-at-html-tags', node, 'Render escaped text.');
				break;
			case 'ExpressionTag':
				checkExpression(node, warn);
				break;
			case 'IfBlock':
				checkBranches(node, source, warn);
				break;
			case 'AssignmentExpression':
			case 'CallExpression':
				checkDom(node, dom, warn);
				break;
		}
		if (['ImportDeclaration', 'ExportNamedDeclaration', 'CallExpression'].includes(node.type))
			checkScript(node, warn, file);
	}
}
function checkBranches(node, source, warn) {
	const seen = new Set();
	for (let branch = node; branch?.type === 'IfBlock'; branch = branch.alternate?.nodes[0]) {
		const test = source.slice(branch.test.start, branch.test.end);
		if (seen.has(test))
			warn('no-dupe-else-if-blocks', branch.test, 'Remove the repeated condition.');
		seen.add(test);
		if (!branch.alternate?.nodes[0]?.elseif) break;
	}
}
function checkDom(node, dom, warn) {
	const ref = node.callee ?? node.left;
	if (!dom.has(ref.object?.name)) return;
	const methods =
		/^(?:appendChild|insertBefore|normalize|removeChild|replaceChild|after|append|before|insertAdjacentElement|insertAdjacentHTML|insertAdjacentText|prepend|remove|replaceChildren|replaceWith)$/;
	const fields = /^(?:textContent|innerHTML|outerHTML|innerText|outerText)$/;
	if ((node.callee ? methods : fields).test(ref.property?.name))
		warn('no-dom-manipulating', ref, 'Update Svelte state instead of the bound element.');
}
function badge(node, report) {
	if (!node.source) return;
	if (
		/(?:^|\/)badge(?:\/|\.|$)/.test(node.source.value) ||
		node.specifiers?.some((s) =>
			[s.imported?.name, s.exported?.name, s.local?.name].includes('Badge')
		)
	)
		report('local/no-pills', node.start, 'Remove the Badge import. Show plain text or an icon.');
}
function lintComponent(source, file, report, locate, comment) {
	const masked = source.replace(
		/<style\b[^>]*lang=["']scss["'][^>]*>[\s\S]*?<\/style>/g,
		(block, offset) =>
			block.replace(/^\s*\/\/[^\n]*/gm, (match, index) => {
				const start = offset + index + match.indexOf('//');
				comment({ value: match.trim().slice(2), start, end: offset + index + match.length });
				return match.replace(/[^\n]/g, ' ');
			})
	);
	const root = parse(masked, { modern: true, filename: file });
	const nodes = [root];
	for (const child of [root.module, root.instance, root.options, root.css])
		walk(child, nodes, root);
	const templateStart = nodes.length;
	walk(root.fragment, nodes, root);
	for (const c of root.comments ?? []) comment(c);
	for (const c of root.css?.comments ?? []) comment(c);
	for (const node of nodes) {
		if (node.type === 'Comment') comment(node);
		if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration')
			badge(node, report);
	}
	unusedIgnores(
		source,
		file,
		[...(root.comments ?? []), ...nodes.filter((n) => n.type === 'Comment')],
		report
	);
	syntax(nodes, source, file, report, templateStart);
	templateDepth(nodes.slice(templateStart), report);
	template(nodes, source, file, report);
	if (!file.startsWith('src/lib/components/ui/') || GENERATED_UI_PATHS.includes('!' + file))
		lintStyle(root, source, file, locate, report);
}
function locator(source) {
	const starts = [0];
	for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
	return (offset) => {
		let lo = 0,
			hi = starts.length;
		while (lo + 1 < hi) {
			const mid = (lo + hi) >> 1;
			if (starts[mid] <= offset) lo = mid;
			else hi = mid;
		}
		return { line: lo + 1, column: offset - starts[lo] };
	};
}
export function lint(file, source) {
	const diagnostics = [];
	const allowed = new Map();
	const locate = locator(source);
	const report = (rule, position, message) => {
		const { line, column } = typeof position === 'number' ? locate(position) : position;
		diagnostics.push({ rule, line, column: column + 1, message });
	};
	const comment = (c) => checkComment(c, locate, report, allowed);
	if (file.endsWith('.svelte')) lintComponent(source, file, report, locate, comment);
	else {
		const parsed = parseSync(file, source);
		for (const c of parsed.comments) comment(c);
		if (/\.svelte\.[jt]s$/.test(file)) {
			const nodes = [];
			walk(parsed.program, nodes);
			syntax(nodes, source, file, report);
		}
		for (const node of parsed.program.body) badge(node, report);
	}
	return diagnostics.filter((d) => !allowed.has(d.rule + ':' + d.line));
}
