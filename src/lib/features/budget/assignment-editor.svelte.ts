import type { Id } from '$convex/_generated/dataModel';
import {
	type AssignmentIntent,
	formatAssignmentIntent,
	formatCents,
	parseAssigned,
	parseAssignmentIntent
} from '$lib/shared/domain/money';

import type { BudgetMonth } from './budget.svelte';
import { press, type KeypadEntry, type KeypadKey } from './domain/keypad';

interface AssignedCell {
	readonly amount: number;
	readonly month: string;
	readonly categoryId: Id<'categories'>;
}

interface Draft {
	readonly entry: KeypadEntry;
	readonly absolute?: boolean | undefined;
	readonly appendedTo?: string | undefined;
	readonly relative?: boolean | undefined;
	readonly prior?: AssignmentIntent | undefined;
}

export class AssignmentEditor {
	readonly #budget: BudgetMonth;
	readonly #cell: () => AssignedCell;
	#draft = $state.raw<Draft | null>(null);
	#invalid = $state(false);

	readonly #assignment = $derived.by(() => {
		const { month, categoryId } = this.#cell();
		return this.#budget.assignment(month, categoryId);
	});
	readonly #base = $derived.by(() => this.#assignment.amount ?? this.#cell().amount);
	readonly #expression = $derived.by(() => {
		if (this.#draft === null) return null;
		const { entry, absolute, appendedTo, relative, prior } = this.#draft;
		const { text } = entry;
		if (text === appendedTo) return null;
		if (relative && appendedTo && text.startsWith(appendedTo)) {
			const suffix = text.slice(appendedTo.length);
			if (/^[+−-]/.test(suffix)) return { text: suffix, absolute: false, prior: undefined };
		}
		return { text, absolute, prior };
	});
	readonly result = $derived.by(() =>
		this.#expression === null
			? this.#base
			: parseAssigned(
					this.#expression.text,
					this.#base,
					this.#expression.absolute,
					this.#expression.prior
				)
	);

	constructor(budget: BudgetMonth, cell: () => AssignedCell) {
		this.#budget = budget;
		this.#cell = cell;
	}

	get entry(): KeypadEntry {
		if (this.#draft !== null) return this.#draft.entry;
		const { queued } = this.#assignment;
		const text =
			queued === undefined
				? formatCents(this.#base).replace('$', '')
				: formatAssignmentIntent(queued);
		return { text, trailing: null };
	}

	get text() {
		return this.entry.text;
	}

	get fresh() {
		return this.#draft === null;
	}

	get pending() {
		return this.#assignment.pending || this.#assignment.queued !== undefined;
	}

	get busy() {
		return this.#assignment.saving || this.pending;
	}

	get refused() {
		return this.#assignment.refused;
	}

	get invalid() {
		return this.#invalid;
	}

	get restorable() {
		return this.#invalid || this.refused || !this.fresh || this.#assignment.queued !== undefined;
	}

	beginReplacing(text: string) {
		if (this.#draft !== null)
			this.#draft = { entry: { text, trailing: null }, prior: this.#draft.prior };
	}

	beginAppending(text: string) {
		if (this.#draft !== null) return;
		const { pending, queued } = this.#assignment;
		this.#draft = {
			entry: { text, trailing: null },
			appendedTo: queued === undefined ? text : undefined,
			relative: pending,
			absolute: queued === undefined ? this.#base < 0 : queued.kind === 'set'
		};
	}

	type(text: string) {
		this.#write({ text, trailing: null });
	}

	press(key: KeypadKey) {
		const entry = press(this.entry, this.fresh, key);
		if (key === 'clear') this.#draft = { entry };
		else if (entry.trailing !== null && entry.trailing !== '.') this.beginAppending(entry.text);
		this.#invalid = false;
		this.#write(entry);
	}

	#write(entry: KeypadEntry) {
		const { text } = entry;
		const { queued } = this.#assignment;
		const prior = this.#draft === null ? queued : this.#draft.prior;
		if (text === '') this.#draft = { entry, prior };
		else if (prior) this.#draft = /^[+−-]/.test(text.trimStart()) ? { entry, prior } : { entry };
		else this.#draft = { ...this.#draft, entry };
		if (queued === undefined) return;
		const { month, categoryId } = this.#cell();
		this.#budget.cancelQueued(month, categoryId);
	}

	#intent(): AssignmentIntent | undefined {
		if (this.#expression === null) return undefined;
		const { text, absolute, prior } = this.#expression;
		if (this.pending) return parseAssignmentIntent(text, this.#base, absolute, prior);
		return this.result === undefined ? undefined : { kind: 'set', amount: this.result };
	}

	#submit(typed: AssignmentIntent) {
		const { amount, month, categoryId } = this.#cell();
		if (!this.pending && this.refused && this.result === amount) {
			this.#budget.restore(month, categoryId);
			return true;
		}
		if (!this.pending && !this.refused && this.result === this.#base) return true;
		return this.#budget.submitAssignment(month, categoryId, typed, this.#base);
	}

	settle(retry = false) {
		if (this.#expression === null) {
			if (retry && this.refused && this.pending) return false;
			this.#invalid = false;
			this.#draft = null;
			if (!retry || !this.refused) return true;
			const { month, categoryId } = this.#cell();
			this.#budget.retry(month, categoryId);
			return true;
		}
		const intent = this.#intent();
		this.#invalid = intent === undefined || !this.#submit(intent);
		if (!this.#invalid) this.#draft = null;
		return !this.#invalid;
	}

	retry() {
		return !this.pending && this.settle(true);
	}

	restore() {
		const { month, categoryId } = this.#cell();
		this.#invalid = false;
		this.#draft = null;
		this.#budget.restore(month, categoryId);
	}
}
