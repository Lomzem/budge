declare module 'svelte/internal/client' {
	export function effect_root(run: () => void): () => void;
	export function render_effect(run: () => unknown): void;
}
