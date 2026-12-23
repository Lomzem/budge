const FAR_ENOUGH = 64;
const SIDEWAYS = 1.5;

export function swipeOf(dx: number, dy: number): 'left' | 'right' | undefined {
	if (Math.abs(dx) < FAR_ENOUGH || Math.abs(dx) <= Math.abs(dy) * SIDEWAYS) return undefined;
	return dx < 0 ? 'left' : 'right';
}
