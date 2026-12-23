import type { RegisterController } from './register.svelte';

export function bulkPress(register: RegisterController) {
	let press: Pick<RegisterController, 'rows' | 'selected'> | undefined;
	return {
		onpointerdowncapture() {
			const { rows, selected } = register;
			press = register.bulkBlocked ? undefined : { rows, selected };
		},
		onpointercancel() {
			press = undefined;
		},
		onclickcapture(event: MouseEvent) {
			if (event.detail === 0) return;
			const start = press;
			press = undefined;
			if (start?.rows === register.rows && start.selected === register.selected) return;
			event.preventDefault();
			event.stopPropagation();
		}
	};
}
