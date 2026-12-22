export const NO_SVELTE_EFFECT =
	'Derive the value, act in the event handler or data arrival that causes it, or attach to the element.';

export function namesTheEffectRune(node) {
	if (node.type !== 'Identifier' || node.name !== '$effect') return false;
	const { parent } = node;
	const namesAMember =
		!parent.computed &&
		(parent.property === node || (parent.key === node && parent.value !== node));
	return !namesAMember;
}

export default {
	create: (context) => ({
		Identifier(node) {
			if (namesTheEffectRune(node)) context.report({ node, message: NO_SVELTE_EFFECT });
		}
	})
};
