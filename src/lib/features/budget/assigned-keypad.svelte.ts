import { createContext } from 'svelte';

import type { Id } from '$convex/_generated/dataModel';

import { AssignmentEditor } from './assignment-editor.svelte';
import type { BudgetMonth } from './budget.svelte';

interface KeypadTarget {
	readonly month: string;
	readonly categoryId: Id<'categories'>;
	readonly inTable: boolean;
}

export class AssignedKeypad {
	readonly #budget: BudgetMonth;
	readonly #tableOrder: () => readonly Id<'categories'>[];
	#opened = $state.raw<{ target: KeypadTarget; editor: AssignmentEditor } | null>(null);

	readonly editing = $derived.by(() => {
		if (this.#opened === null || this.#budget.stale) return null;
		const { target, editor } = this.#opened;
		const category = this.#categoryAt(target);
		return category === undefined ? null : { target, editor, category };
	});
	readonly retries = $derived.by(() => {
		if (this.editing === null) return false;
		const { fresh, refused, pending } = this.editing.editor;
		return fresh && refused && !pending;
	});
	readonly hasNext = $derived.by(() => this.#beside(1) !== undefined);

	constructor(budget: BudgetMonth, tableOrder: () => readonly Id<'categories'>[]) {
		this.#budget = budget;
		this.#tableOrder = tableOrder;
	}

	#categoryAt({ month, categoryId }: KeypadTarget) {
		const view = this.#budget.shown;
		if (view?.month !== month) return undefined;
		return [...view.groups.flatMap((group) => group.categories), ...view.hidden].find(
			(category) => category.id === categoryId
		);
	}

	#beside(offset: 1 | -1) {
		const target = this.editing?.target;
		if (!target?.inTable) return undefined;
		const order = this.#tableOrder();
		const at = order.indexOf(target.categoryId);
		return at === -1 ? undefined : order[at + offset];
	}

	isEditing({ month, categoryId }: Omit<KeypadTarget, 'inTable'>) {
		const target = this.editing?.target;
		return target?.categoryId === categoryId && target.month === month;
	}

	open(target: KeypadTarget): boolean {
		if (this.isEditing(target)) return true;
		if (this.editing !== null && !this.editing.editor.settle()) return false;
		const editor = new AssignmentEditor(this.#budget, () => ({
			...target,
			amount: this.#categoryAt(target)?.assigned ?? 0
		}));
		this.#opened = { target, editor };
		return true;
	}

	#step(offset: 1 | -1): boolean {
		const categoryId = this.#beside(offset);
		const target = this.editing?.target;
		if (categoryId === undefined || target === undefined) return false;
		return this.open({ ...target, categoryId });
	}

	next() {
		return this.#step(1);
	}

	previous() {
		return this.#step(-1);
	}

	done(): boolean {
		return this.#settleAndClose(this.retries);
	}

	leave(): boolean {
		return this.#settleAndClose(false);
	}

	#settleAndClose(retry: boolean) {
		if (this.editing !== null && !this.editing.editor.settle(retry)) return false;
		this.close();
		return true;
	}

	cancel() {
		if (this.editing !== null && !this.editing.editor.fresh) this.editing.editor.restore();
		this.close();
	}

	close() {
		this.#opened = null;
	}
}

export const [getAssignedKeypad, setAssignedKeypad] = createContext<AssignedKeypad>();
