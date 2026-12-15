import {
	attr,
	attrTexts,
	classes,
	correlated,
	visibleText,
	inlineElement,
	runs
} from './variants.mjs';
import { BANNED_COPY, POPUP_CONTENT, EMPTY_STATE } from '../policy.ts';

const copyNames = new Set(['aria-label', 'aria-description', 'placeholder', 'title', 'alt']);
const boundary = /^(AlertDialog|Dialog)\.(Content|Root)$/;
const control =
	/^(?:h[1-6]|label|Label|legend|input|Input|select|textarea|button|Button|(?:AlertDialog|Dialog|Card)\.Title)$/;
const normalized = (text) => text.trim().replace(/\s+/g, ' ');
const titleKey = (text) => normalized(text.replace(/[.!?]+\s*$/, '')).toLowerCase();

const instruction = /^(?:Enter .+ to (?:see|show) .+|Here(?: is| are|['’]s) your\b)/i;
const action = /^(?:Use|Choose|Select|Add|Pick|Enter|View|Manage|See|Set|Track|Save)\b/i;
const interaction = /^(?:Type|Tap|Click|Press|Open|Start|Review|Connect|Create|Drag|Swipe)\b/i;
const subtitle =
	/\b(?:your|you|how|where|what|overview of|breakdown of|summary of|at a glance|in one place|over time|shows?|helps?|lets?)\b/i;
const limit =
	/\b(?:at most|at least|up to|(?:more|less|greater|fewer) than)\b|^(?:Enter |Type |Choose |Select )?(?:an? )?(?:positive|negative|nonzero) \w+[.!]?$/i;
const range = /\b(?:between|before|after) [−+-]?(?:[$£€](?:\d|X\b)|\d)/i;
const dateLimit =
	/\bdate (?:between|before|after) (?:today|tomorrow|yesterday|(?:the|your) (?:[\w-]+ ){0,2}date)\b/i;
const dynamicRange =
	/\b(?:amount|date|balance|day|time|number|value|rate|quantity) (?:between|before|after) X\b|^Enter between X and X[.!]?$|\bbetween X and X (?:days?|months?|years?|transactions?|characters?)\b/i;
const consequence = /^(?:Only some |Not all |(?:You |\w+ )?(?:must|cannot|can't|couldn't) )/i;
const sentence = /[\p{L}\d][.!?]["”’')\]]?(?=\s|$)/u;
function constraint(text) {
	return limit.test(text) || dateLimit.test(text) || range.test(text) || dynamicRange.test(text);
}
function guidance(text, secondary) {
	if (action.test(text) || interaction.test(text))
		return sentence.test(text) || /\b(?:an?|the|your|to|below|above|here)\b/i.test(text);
	return (
		secondary && subtitle.test(text) && !/(?:\bX|\d%?)$/.test(text) && text.split(' ').length >= 4
	);
}
function prose(text, { description, muted, subordinate, protectedText, label }) {
	if (EMPTY_STATE.test(text)) return true;
	if (protectedText || !text.replaceAll('X', '').match(/\p{L}/u)) return false;
	if (instruction.test(text)) return true;
	if (constraint(text) || consequence.test(text.replace(/^(?:X\s*)+/, ''))) return false;
	if (description) return true;
	if (subordinate && (action.test(text) || /^(?:This|Here|You)\b/i.test(text))) return true;
	const secondary = muted || subordinate;
	if (secondary && sentence.test(text)) return true;
	return !label && guidance(text, secondary);
}
function descendantText(node) {
	if (node.type === 'Text') return Boolean(node.data.trim());
	if (node.type === 'ExpressionTag') return true;
	if (node.type === 'SnippetBlock') return false;
	if (node.type === 'Fragment') return node.nodes.some(descendantText);
	return [
		node.fragment,
		node.body,
		node.consequent,
		node.alternate,
		node.fallback,
		node.pending,
		node.then,
		node.catch
	].some((child) => child && descendantText(child));
}
function roundButton(node, tokens) {
	const size = (prefix) => tokens.find((token) => token.startsWith(prefix))?.slice(prefix.length);
	const width = size('w-') ?? size('size-');
	const height = size('h-') ?? size('size-');
	if (width && height) return width === height;
	if (tokens.includes('aspect-square')) return true;
	if (width || height || size('px-') !== size('py-')) return false;
	return node.fragment.nodes.some((n) => n.type === 'Component' || n.name === 'svg');
}
function allowsRoundControl(node) {
	if (/^(?:Checkbox|Switch|RadioGroup\.Item|Progress|ScrollArea\.Thumb)$/.test(node.name))
		return true;
	if (
		attrTexts(attr(node, 'role')).some((role) =>
			['checkbox', 'radio', 'switch', 'progressbar', 'scrollbar'].includes(role)
		)
	)
		return true;
	return (
		node.name === 'input' &&
		attrTexts(attr(node, 'type')).some((type) => type === 'checkbox' || type === 'radio')
	);
}
function pill({ node, role, texts }, tokens) {
	const has = (re) => tokens.some((t) => re.test(t));
	if (has(/^(?:(?:status|count|filter)-)?(?:pill|badge|chip|tag)$/)) return true;
	if (tokens.includes('rounded-full')) {
		if (descendantText(node.fragment)) return true;
		if (allowsRoundControl(node)) return false;
		if (role === 'button' || role === 'Button') return !roundButton(node, tokens);
		return has(/^px?-(?!0$)/);
	}
	if (!texts.length) return false;
	return (
		has(/^(inline-flex|inline-block|w-fit)$/) &&
		has(/^px-(?:0\.5|[12](?:\.5)?)$/) &&
		has(/^py-(?:0|0\.5|1)$/) &&
		has(/^text-(xs|sm)$/) &&
		has(/^(?:bg-|border(?:-|$)|ring(?:-|$))/)
	);
}
function checkClasses(item, popup, report) {
	const { node, sets } = item;
	if (node.name === 'select')
		report(
			'local/ui-primitives',
			node.start,
			'Use SelectField or CategoryPicker instead of a native select.'
		);
	if (sets.some((tokens) => tokens.some((t) => /^overflow-(?:[xy]-)?(?:auto|scroll)$/.test(t))))
		report('local/ui-primitives', node.start, 'Use ScrollArea for scrolling.');
	if (
		popup &&
		sets.some((tokens) => tokens.some((t) => /^(?:animate|fade|zoom|slide)-out/.test(t)))
	)
		report(
			'local/popup-exit',
			node.start,
			'Remove data-closed exit animations so the next tap reaches its target.'
		);
	if (sets.some((tokens) => pill(item, tokens)))
		report(
			'local/no-pills',
			node.start,
			'Show the count, status or filter as plain text or an icon.'
		);
}
function copy(texts, start, report) {
	const words = Math.max(
		...texts.map((t) => t.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length)
	);
	if (words > 12)
		report('local/concise-copy', start, `${words} words of UI copy. Keep at most 12.`);
	for (const { regex, why, instead } of BANNED_COPY) {
		const counts = new Map();
		for (const text of texts) {
			const current = new Map();
			for (const [match] of text.replace(/\s+/g, ' ').matchAll(regex))
				current.set(match, (current.get(match) ?? 0) + 1);
			for (const [match, n] of current) counts.set(match, Math.max(n, counts.get(match) ?? 0));
		}
		for (const [match, n] of counts)
			for (let i = 0; i < n; i++)
				report('local/banned-copy', start, `"${match}" ${why} ${instead}`);
	}
}
function repeated(node, sets, source) {
	const title = attr(node, 'title');
	if (!title) return false;
	const expressions = new Map();
	function expression(part) {
		const code = source.slice(part.start, part.end);
		if (!expressions.has(code)) expressions.set(code, expressions.size);
		return '\uFFFC' + String(expressions.get(code)) + '\uFFFC';
	}
	const clipped = sets.some((tokens) => tokens.some((t) => /^(truncate|line-clamp-)/.test(t)));
	return correlated((test) => {
		const bindings = { expression, test };
		const labels = attrTexts(attr(node, 'aria-label'), bindings);
		if (!clipped) labels.push(...visibleText(node.fragment.nodes, bindings));
		const titles = new Set(attrTexts(title, bindings).map(titleKey).filter(Boolean));
		return labels.map(
			(text) =>
				titles.has(titleKey(text)) || titles.has(titleKey(text.replace(/\uFFFC\d+\uFFFC/g, '')))
		);
	}).includes(true);
}
function roleOf(node, aliases) {
	const [root, ...path] = node.name.split('.');
	return [aliases.get(root) ?? root, ...path].join('.');
}
function confirmation(scope, members) {
	const has = (name) => members.some((item) => item.role === name);
	if (scope?.role === 'AlertDialog.Content')
		return has('AlertDialog.Action') && has('AlertDialog.Cancel');
	const title = members.find((item) => item.role === 'Dialog.Title');
	const text = title?.texts.join(' ') ?? '';
	const buttons = members.filter(({ role }) => role === 'button' || role === 'Button');
	if (/^Delete\b/.test(text))
		return (
			scope?.role === 'Dialog.Content' &&
			buttons.some(({ node }) => attrTexts(attr(node, 'variant')).includes('destructive'))
		);
	if (!text.endsWith('?') || title?.section?.role !== 'Dialog.Header') return false;
	const footer = members.find((item) => item.role === 'Dialog.Footer');
	if (!footer) return false;
	const actions = buttons.filter((item) => item.section === footer);
	return (
		actions.some(({ texts }) => texts.includes('Cancel')) &&
		actions.some(({ node, texts }) => attr(node, 'onclick') && !texts.includes('Cancel'))
	);
}
function aliasesOf(imports) {
	const aliases = new Map();
	for (const statement of imports) {
		const module = statement.source.value.split('/').at(-1);
		if (module === 'button') {
			const buttons = statement.specifiers.filter((s) =>
				['Button', 'Root'].includes(s.imported?.name)
			);
			for (const s of buttons) aliases.set(s.local.name, 'Button');
		}
		const namespace = { dialog: 'Dialog', 'alert-dialog': 'AlertDialog', card: 'Card' }[module];
		if (!namespace) continue;
		for (const s of statement.specifiers) {
			const part = s.imported?.name?.replace(new RegExp('^' + namespace), '');
			aliases.set(s.local.name, part ? namespace + '.' + part : namespace);
		}
	}
	return aliases;
}
function previous(node) {
	for (let fragment = node.parent; fragment; fragment = fragment.parent) {
		if (fragment.type !== 'Fragment') continue;
		const other = fragment.nodes
			.slice(0, fragment.nodes.indexOf(node))
			.findLast((n) => n.type !== 'Comment' && (n.type !== 'Text' || n.data.trim()));
		if (other) return other;
		node = fragment.parent;
		if (node?.type !== 'IfBlock' && !['div', 'span'].includes(node?.name)) break;
	}
}
function inspectText(item, confirmed, report) {
	const { node, role, sets, texts } = item;
	const description = /^(?:Card|Dialog|AlertDialog)\.Description$/.test(role);
	if (
		!description &&
		(node.type !== 'RegularElement' ||
			/^(?:a|button|label|legend|option|title|textarea|summary)$/.test(role))
	)
		return;
	const muted = sets.some((tokens) => tokens.includes('text-muted-foreground'));
	const subordinate = control.test(item.previousRole);
	const protectedText = confirmed || item.warning;
	const label =
		item.label ||
		control.test(role) ||
		node.fragment.nodes.every((n) => n.name === 'a' || (n.type === 'Text' && !n.data.trim()));
	if (texts.some((text) => prose(text, { description, muted, subordinate, protectedText, label })))
		report(
			'local/no-ui-prose',
			node.start,
			'Remove the explanation. Keep the value, constraint, action or confirmation impact.'
		);
}
function element(node, aliases, bindings) {
	const sets = classes(node, bindings);
	const texts = visibleText(node.fragment.nodes).map(normalized).filter(Boolean);
	const role = roleOf(node, aliases);
	const warning =
		attrTexts(attr(node, 'role')).includes('alert') ||
		sets.some((tokens) =>
			tokens.some((t) => /^(?:text-(?:warning|destructive)|bg-warning-tint)$/.test(t))
		) ||
		role === 'details';
	return { node, role, sets, texts, warning };
}
export function template(nodes, source, file, report) {
	const imports = nodes.filter((n) => n.type === 'ImportDeclaration');
	const aliases = aliasesOf(imports);
	const bindings = new Map(
		nodes
			.filter((n) => n.type === 'VariableDeclarator' && n.id.name)
			.map((n) => [n.id.name, n.init])
	);
	const scopes = collect(nodes, aliases, bindings, report);
	for (const [scope, members] of scopes) inspect(scope, members, source, file, bindings, report);
}
function scopeOf(item, items) {
	for (let p = item.node.parent; p; p = p.parent) {
		const outer = items.get(p);
		if (!outer) continue;
		if (boundary.test(outer.role)) return outer;
		if (outer.warning) item.warning = true;
		if (control.test(outer.role) || outer.role === 'a') item.label = true;
		if (/^Dialog\.(Header|Footer)$/.test(outer.role)) item.section ??= outer;
	}
	return null;
}
function collect(nodes, aliases, bindings, report) {
	const scopes = new Map([[null, []]]);
	const items = new Map();
	for (const node of nodes) {
		if (node.type === 'Fragment' && !inlineElement(node.parent) && node.parent?.name !== 'title')
			runs(node, (texts, start) => copy(texts, start, report));
		if (node.type === 'Attribute' && copyNames.has(node.name))
			copy(attrTexts(node), node.start, report);
		if (!['Component', 'RegularElement'].includes(node.type)) continue;
		const item = element(node, aliases, bindings);
		item.previousRole = items.get(previous(node))?.role;
		items.set(node, item);
		const scope = scopeOf(item, items);
		if (!scopes.has(scope)) scopes.set(scope, []);
		scopes.get(scope).push(item);
	}
	return scopes;
}
function inspect(scope, members, source, file, bindings, report) {
	const confirmed = confirmation(scope, members);
	for (const item of members) {
		const { node, sets } = item;
		const protectedScope =
			item.role !== 'AlertDialog.Description' || scope?.role === 'AlertDialog.Content';
		inspectText(item, confirmed && protectedScope, report);
		const popup =
			POPUP_CONTENT.test(file) &&
			attrTexts(attr(node, 'class'), { values: bindings }).some((t) =>
				/\bdata-closed:(animate|fade|zoom|slide)-out/.test(t)
			);
		checkClasses(item, popup, report);
		if (/^(?:\w+\.)?Badge$/.test(node.name))
			report('local/no-pills', node.start, 'Replace Badge with plain text.');
		if (repeated(node, sets, source))
			report('local/no-redundant-title', attr(node, 'title').start, 'Remove the repeated title.');
	}
}
