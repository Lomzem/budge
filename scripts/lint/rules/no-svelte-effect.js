export const NO_SVELTE_EFFECT =
	'Derive the value, act in the event handler or data arrival that causes it, or attach to the element.';

function importsTheLegacyEffect(node) {
	const { source } = node;
	const name = source.type === 'TemplateLiteral' ? source.quasis[0].value.cooked : source.value;
	return name === 'svelte/legacy';
}

function namesTheEffectRune(node) {
	if (node.name !== '$effect') return false;
	const { parent } = node;
	const namesAMember =
		!parent.computed &&
		(parent.property === node || (parent.key === node && parent.value !== node));
	return !namesAMember;
}

export function reachesSvelteEffect(node) {
	if (node.type === 'ImportExpression') return importsTheLegacyEffect(node);
	return node.type === 'Identifier' && namesTheEffectRune(node);
}

export default {
	create(context) {
		const inspect = (node) => {
			if (reachesSvelteEffect(node)) context.report({ node, message: NO_SVELTE_EFFECT });
		};
		return { Identifier: inspect, ImportExpression: inspect };
	}
};
