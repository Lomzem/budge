import type { Attachment } from 'svelte/attachments';
import { on } from 'svelte/events';

export interface BottomPadding {
	readonly set: (pixels: number) => void;
	readonly release: () => void;
}

export function bottomPadding(node: HTMLElement): BottomPadding {
	const before = node.style.paddingBottom;
	const listeners = new AbortController();
	const options = { capture: true, signal: listeners.signal };
	let pressing = false;
	let released = false;

	function restore() {
		listeners.abort();
		node.style.paddingBottom = before;
	}

	function press({ button, target }: MouseEvent) {
		pressing = button === 0 && target instanceof Element && target.closest('button') !== null;
	}

	function letGo() {
		pressing = false;
		if (released) restore();
	}

	node.addEventListener('mousedown', press, options);
	window.addEventListener('mouseup', letGo, options);
	window.addEventListener('pointercancel', letGo, options);
	window.addEventListener('blur', letGo, { signal: listeners.signal });
	return {
		set(pixels) {
			node.style.paddingBottom = pixels > 0 ? `${String(pixels)}px` : before;
		},
		release() {
			released = true;
			if (!pressing) restore();
		}
	};
}

export const viewportPadding: Attachment<HTMLElement> = (node) => {
	const viewport = window.visualViewport;
	if (!viewport) return;
	const padding = bottomPadding(node);
	function clearTheKeyboard() {
		if (!viewport || viewport.scale > 1) return;
		const covered = document.documentElement.clientHeight - viewport.offsetTop - viewport.height;
		padding.set(Math.round(covered));
	}
	clearTheKeyboard();
	const stopResize = on(viewport, 'resize', clearTheKeyboard);
	const stopScroll = on(viewport, 'scroll', clearTheKeyboard);
	return () => {
		stopResize();
		stopScroll();
		padding.release();
	};
};
