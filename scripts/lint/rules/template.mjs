import {
	attr,
	attrTexts,
	classes,
	correlated,
	visibleText,
	inlineElement,
	runs,
	variants
} from './variants.mjs';
import { BANNED_COPY, POPUP_CONTENT, proseIn } from '../policy.ts';

const copyNames = new Set(['aria-label', 'aria-description', 'placeholder', 'title', 'alt']);
const spokenNames = new Set(['aria-label', 'alt']);
const subheading =
	/^(?:h[2-6]|(?:\w+\.)*(?:Description|GroupHeading|GroupLabel)|(?:DropdownMenu|ContextMenu|Menubar|Select)\.Label)$/;
const explanatoryProp = /^(?:hint|help|helpText|helperText|description|subtitle|subheading)$/;
const control =
	/^(?:h1|label|Label|legend|input|Input|select|textarea|button|Button|(?:AlertDialog|Dialog|Card)\.Title)$/;
const normalized = (text) => text.trim().replace(/\s+/g, ' ');
const titleKey = (text) => normalized(text.replace(/[.!?]+\s*$/, '')).toLowerCase();

const instruction = /^(?:Enter .+ to (?:see|show) .+|Here(?: is| are|['’]s) your\b)/i;
const action = /^(?:Use|Choose|Select|Add|Pick|Enter|View|Manage|See|Set|Track|Save)\b/i;
const interaction = /^(?:Type|Tap|Click|Press|Open|Start|Review|Connect|Create|Drag|Swipe)\b/i;
const subtitle =
	/\b(?:your|you|how|where|what|overview of|breakdown of|summary of|at a glance|in one place|over time|shows?|helps?|lets?)\b/i;
function guidance(text, secondary) {
	if (action.test(text) || interaction.test(text))
		return /\b(?:an?|the|to|below|above|here)\b/i.test(text);
	return (
		secondary && subtitle.test(text) && !/(?:\bX|\d%?)$/.test(text) && text.split(' ').length >= 4
	);
}
function prose(text, { muted, subordinate, label }) {
	if (!text.replaceAll('X', '').match(/\p{L}/u)) return false;
	if (instruction.test(text)) return true;
	if (subordinate && (action.test(text) || /^(?:This|Here)\b/i.test(text))) return true;
	return !label && guidance(text, muted || subordinate);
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
function explains(texts, start, report) {
	const found = texts.map(proseIn).find(Boolean);
	if (found)
		report('local/no-ui-prose', start, `${found} Use a label, a value, a table or an action.`);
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
const pascal = (name) => name.replace(/(?:^|-)(\w)/g, (_, letter) => letter.toUpperCase());
function primitiveOf(source) {
	const [, folder, file] = /\/ui\/([\w-]+)(?:\/([\w-]+)(?:\.svelte)?)?$/.exec(source) ?? [];
	if (!folder) return;
	const part = file?.startsWith(folder + '-') ? '.' + pascal(file.slice(folder.length + 1)) : '';
	return { namespace: pascal(folder), part };
}
function aliasesOf(imports) {
	const aliases = new Map();
	for (const statement of imports) {
		const primitive = primitiveOf(statement.source.value);
		if (!primitive) continue;
		const { namespace, part } = primitive;
		for (const { local, imported } of statement.specifiers) {
			const name = imported?.name?.replace(new RegExp('^' + namespace), '') ?? '';
			const root = name === '' || name === 'Root';
			aliases.set(local.name, namespace + (root ? part : '.' + name));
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
function inspectText(item, report) {
	const { node, role, sets, texts } = item;
	if (
		node.type !== 'RegularElement' ||
		/^(?:a|button|label|legend|option|title|textarea|summary)$/.test(role)
	)
		return;
	const muted = sets.some((tokens) => tokens.includes('text-muted-foreground'));
	const subordinate = control.test(item.previousRole);
	const label =
		item.label ||
		control.test(role) ||
		node.fragment.nodes.every((n) => n.name === 'a' || (n.type === 'Text' && !n.data.trim()));
	if (texts.some((text) => !proseIn(text) && prose(text, { muted, subordinate, label })))
		report('local/no-ui-prose', node.start, 'Remove the explanation. Keep the value or action.');
}
function inspectHeading({ node, role }, report) {
	const spoken = attrTexts(attr(node, 'role')).includes('heading');
	if (subheading.test(role) || spoken)
		report(
			'local/no-subheadings',
			node.start,
			'Keep one h1 or dialog title. Use a legend, a labelled region or a row.'
		);
	const named = attr(node, 'heading');
	if (named && role === 'Command.Group')
		report('local/no-subheadings', named.start, 'Show the group on each option instead.');
	if (node.type !== 'Component') return;
	for (const attribute of node.attributes)
		if (explanatoryProp.test(attribute.name))
			report('local/no-ui-prose', attribute.start, `Remove the ${attribute.name} text.`);
}
function element(node, aliases, bindings) {
	const sets = classes(node, bindings);
	const texts = visibleText(node.fragment.nodes).map(normalized).filter(Boolean);
	return { node, role: roleOf(node, aliases), sets, texts };
}
export function template(nodes, source, file, report) {
	const imports = nodes.filter((n) => n.type === 'ImportDeclaration');
	const aliases = aliasesOf(imports);
	const bindings = new Map(
		nodes
			.filter((n) => n.type === 'VariableDeclarator' && n.id.name)
			.map((n) => [n.id.name, n.init])
	);
	const items = new Map();
	for (const node of nodes) {
		if (node.type === 'Fragment' && !inlineElement(node.parent) && node.parent?.name !== 'title')
			runs(node, (texts, start) => {
				copy(texts, start, report);
				explains(texts, start, report);
			});
		if (node.type === 'Attribute' && copyNames.has(node.name)) {
			copy(attrTexts(node), node.start, report);
			if (!spokenNames.has(node.name)) explains(attrTexts(node), node.start, report);
		}
		if (node.type === 'SvelteElement') {
			const tags = variants(node.tag, { values: bindings });
			inspectHeading({ node, role: tags.find((tag) => subheading.test(tag)) ?? '' }, report);
		}
		if (!['Component', 'RegularElement'].includes(node.type)) continue;
		const item = element(node, aliases, bindings);
		item.previousRole = items.get(previous(node))?.role;
		item.label = labelled(node, items);
		items.set(node, item);
		inspect(item, source, file, bindings, report);
	}
}
function labelled(node, items) {
	for (let p = node.parent; p; p = p.parent) {
		const role = items.get(p)?.role;
		if (role && (control.test(role) || role === 'a')) return true;
	}
	return false;
}
function inspect(item, source, file, bindings, report) {
	const { node, sets } = item;
	inspectText(item, report);
	inspectHeading(item, report);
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
