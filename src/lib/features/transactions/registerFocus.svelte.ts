import type { Id } from '$convex/_generated/dataModel';

import { firstVisible } from '$lib/shared/focusReturn';

import type { Row } from './registerRows.svelte';

type ControlOf = (row: Row | undefined) => HTMLElement | undefined;

const controlOf =
	(attribute: string): ControlOf =>
	(row) =>
		row && firstVisible([`[${attribute}="${row._id}"]`]);

export const editButtonOf = controlOf('data-edit');
export const categoryPickerOf = controlOf('data-category');
export const approveButtonOf = controlOf('data-approve');
const bankActionOf = controlOf('data-bank-action');
const selectBoxOf = controlOf('data-select');

export const menuTrigger = () => firstVisible(['[data-register-actions]']);

export class RegisterFocus {
	approveAllButton: HTMLButtonElement | HTMLAnchorElement | null = $state(null);
	undoButton: HTMLButtonElement | null = $state(null);
	selectButton: HTMLButtonElement | null = $state(null);
	doneButton: HTMLButtonElement | null = $state(null);
	readonly #listed: () => readonly Row[];

	constructor(listed: () => readonly Row[]) {
		this.#listed = listed;
	}

	#firstOf(ids: Iterable<Id<'transactions'>>, control: ControlOf) {
		const candidates = new Set(ids);
		for (const row of this.#listed()) {
			const found = candidates.has(row._id) ? control(row) : undefined;
			if (found !== undefined) return found;
		}
		return undefined;
	}

	#stillWaiting(waiting: readonly Row[], takes: (row: Row) => boolean = () => true) {
		return waiting.find((other) =>
			this.#listed().some((shown) => shown._id === other._id && !shown.approved && takes(shown))
		);
	}

	selecting() {
		(this.doneButton ?? this.selectButton)?.focus();
	}

	afterSelecting() {
		if (document.activeElement === document.body) this.selectButton?.focus();
	}

	undo() {
		this.undoButton?.focus();
	}

	nextUnapproved(waiting: readonly Row[]) {
		const next = this.#stillWaiting(waiting);
		return categoryPickerOf(next) ?? editButtonOf(next) ?? this.approveAllButton ?? menuTrigger();
	}

	neighborOf(at: number, gone: Id<'transactions'> | null) {
		const remaining = this.#listed().filter((row) => row._id !== gone);
		return editButtonOf(remaining[at]) ?? editButtonOf(remaining[at - 1]) ?? menuTrigger();
	}

	afterPick(row: Row, at: number, waiting: readonly Row[], approves: boolean) {
		const bodyFocused = document.activeElement === document.body;
		if (approves && (bodyFocused || document.activeElement === categoryPickerOf(row))) {
			this.nextUnapproved(waiting)?.focus();
			return;
		}
		if (!bodyFocused) return;
		const listed = this.#listed();
		const target = [row, listed[at], listed[at - 1]]
			.map((candidate) => categoryPickerOf(candidate) ?? editButtonOf(candidate))
			.find((element) => element !== undefined);
		(target ?? menuTrigger())?.focus();
	}

	afterApproval(
		waiting: readonly Row[],
		button: HTMLElement | undefined,
		busy: (row: Row) => boolean
	) {
		const focused = document.activeElement;
		if (focused !== button && !(focused === document.body && !button?.isConnected)) return;
		const next = this.#stillWaiting(waiting, (row) => !busy(row));
		const target =
			approveButtonOf(next) ??
			editButtonOf(next) ??
			(this.undoButton?.isConnected ? this.undoButton : null) ??
			this.approveAllButton;
		target?.focus();
	}

	afterRefusal(row: Row) {
		if (document.activeElement === document.body) approveButtonOf(row)?.focus();
	}

	afterApprovingAll(trigger: HTMLElement | null) {
		const stayed =
			document.activeElement === trigger ||
			(!trigger?.isConnected && document.activeElement === document.body);
		if (stayed && this.undoButton?.isConnected) this.undoButton.focus();
	}

	afterResolve(row: Row, at: number) {
		const listed = this.#listed();
		const candidates = [listed[at], listed[at - 1]].filter((candidate) => candidate !== undefined);
		const same = candidates.find((candidate) => candidate._id === row._id);
		if (same) return editButtonOf(same);
		for (const candidate of candidates) {
			const target = bankActionOf(candidate) ?? editButtonOf(candidate);
			if (target !== undefined) return target;
		}
		return menuTrigger();
	}

	afterUndo(ids: Iterable<Id<'transactions'>>, control: ControlOf) {
		(this.#firstOf(ids, control) ?? this.approveAllButton ?? menuTrigger())?.focus();
	}

	afterLoading(ids: Iterable<Id<'transactions'>>, button: EventTarget | null) {
		if (document.activeElement === button || document.activeElement === document.body)
			(this.#firstOf(ids, editButtonOf) ?? this.#firstOf(ids, selectBoxOf))?.focus();
	}
}
