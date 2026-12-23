import { useConvexClient, useMutation } from 'convex-svelte';
import { tick } from 'svelte';
import { MediaQuery, SvelteMap } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { getAccounts } from '$lib/features/accounts';
import { getAvailableNow } from '$lib/features/budget';
import { getShellQueries } from '$lib/features/shell';
import { attempt } from '$lib/shared/attempt';
import type { Choices } from '$lib/shared/choices';
import { DialogSession } from '$lib/shared/dialogSession.svelte';
import { mainRegion, type FocusReturn } from '$lib/shared/focusReturn';
import { errorLabel } from '$lib/shared/errorLabel';

import { categoryChoices, labelOf, rememberCopy, transferChoices } from './categoryChoices';
import { BANK_CHANGE_LIMIT } from './domain/bankChanges';
import { BULK_CATEGORIZE_LIMIT } from './domain/limits';
import { countedTransactions } from './domain/transactionFilters';
import { formatUnapprovedCount, UNAPPROVED_COUNT_LIMIT } from './domain/unapproved';
import { groupByPayee } from './payeeGroups';
import { RegisterFilters } from './registerFilters.svelte';
import {
	approveButtonOf,
	categoryPickerOf,
	editButtonOf,
	RegisterFocus
} from './registerFocus.svelte';
import { RegisterRows, type Row } from './registerRows.svelte';
import { RegisterUndo, touchedBy } from './registerUndo.svelte';
import {
	counted,
	keepsItsCategory,
	keptCategoriesNote,
	SelectionPerScope
} from './selection.svelte';
import { deletionChanges, replacementChanges, type TransactionChange } from './transactionChanges';
import {
	optionOf,
	rowChoiceFor,
	rowTransferAccounts,
	savedOptionOf,
	transferToReplace,
	type RowChoice
} from './transactionDraft';
import { TransactionEditor } from './transactionEditor.svelte';

type TransactionId = Id<'transactions'>;
type AccountId = Id<'accounts'>;
type Replacement = NonNullable<ReturnType<typeof transferToReplace>>;

interface PendingPick {
	readonly option: string;
	readonly accountId: AccountId;
	readonly approved: boolean;
	readonly approves: boolean;
	readonly phase: 'category' | 'lookup' | 'transfer';
}

interface PickedCategory {
	readonly row: Row;
	readonly option: string;
	readonly remember: boolean;
}

interface CategoryChange {
	readonly choice: RowChoice & { remember?: boolean };
	readonly remembers: boolean;
	readonly pending: PendingPick;
}

interface BankRemoval {
	readonly row: Row;
	readonly importId: Id<'imports'>;
}

const NOTHING_PICKED = 'nothing-picked';
const RECEIPT_MS = 3000;

export function payeeOf(row: Pick<Row, 'payeeName' | 'transfer'>) {
	return row.payeeName ?? (row.transfer ? 'Transfer' : 'No Payee');
}

function approvedText(count: number) {
	return `Approved ${counted(count, 'Transaction')}`;
}

function categorizedText(count: number, label: string, approveToo: boolean) {
	return `${counted(count, 'Transaction')} → ${label}${approveToo ? ', approved' : ''}`;
}

function keptText(label: string, kept: number, restored: number) {
	const who = restored === 0 ? counted(kept, 'Transaction') : String(kept);
	return `${who} unchanged in ${label} (earlier Category deleted)`;
}

export class RegisterController {
	readonly #accounts = getAccounts();
	readonly #categories = getShellQueries().categories;
	readonly #available = getAvailableNow();
	readonly #client = useConvexClient();
	readonly #setCleared = useMutation(api.transactions.functions.setCleared);
	readonly #approve = useMutation(api.transactions.functions.approve);
	readonly #approveAll = useMutation(api.transactions.functions.approveAll);
	readonly #approveMany = useMutation(api.transactions.functions.approveMany);
	readonly #unapprove = useMutation(api.transactions.functions.unapprove);
	readonly #categorize = useMutation(api.transactions.functions.categorize);
	readonly #categorizeMany = useMutation(api.transactions.functions.categorizeMany);
	readonly #undoCategorizeMany = useMutation(api.transactions.functions.undoCategorizeMany);
	readonly #resolveBankChange = useMutation(api.imports.functions.resolveBankChange);

	readonly filters: RegisterFilters;
	readonly focus: RegisterFocus;
	readonly editor: TransactionEditor;
	readonly #rows: RegisterRows;
	readonly #selection: SelectionPerScope;
	readonly #undo: RegisterUndo;
	readonly #compact: MediaQuery;
	#destroyed = false;

	readonly #picked = new SvelteMap<TransactionId, PendingPick>();
	readonly #clearing = new SvelteMap<TransactionId, { accountId: AccountId; cleared: boolean }>();
	readonly #approving = new SvelteMap<TransactionId, AccountId>();
	#bulkApproval = $state<{
		scopeAccountId: AccountId | undefined;
		ids: ReadonlySet<TransactionId> | null;
	} | null>(null);
	#bulkCategorization = $state<ReadonlyMap<
		TransactionId,
		{ accountId: AccountId; approved: boolean }
	> | null>(null);
	bulkPick = $state(NOTHING_PICKED);

	#replacement = $state<(PickedCategory & { other: Replacement }) | null>(null);
	#replacementOpener: HTMLElement | undefined;
	readonly #removal = new DialogSession<BankRemoval>();
	#afterRemoval: HTMLElement | undefined;
	#resolving = $state(false);

	#problem = $state('');
	#announcement = $state('');
	#receiptScope = $state('');
	#receiptTimeout: ReturnType<typeof setTimeout> | undefined;

	#edited: Row | undefined;
	#editedAt = -1;
	#deleted: TransactionId | null = null;
	#waitingAtHandOff: Row[] | undefined;
	#waitingOnceSaved: Row[] | undefined;

	readonly rows: Row[] = $derived.by(() => this.#rows.all);
	readonly sections = $derived.by(() => {
		const rows = this.rows;
		const waiting = rows.filter((row) => !row.approved);
		const split =
			this.filters.filtering || waiting.length === 0
				? [{ label: '', rows }]
				: [
						{ label: 'Unapproved', rows: waiting },
						{ label: 'Approved', rows: rows.filter((row) => row.approved) }
					];
		return split.map((section) => ({
			...section,
			payees: this.filters.byPayee ? groupByPayee(section.rows) : []
		}));
	});
	readonly #listed = $derived.by(() =>
		this.sections.flatMap((section) =>
			this.filters.byPayee ? section.payees.flatMap((group) => group.rows) : section.rows
		)
	);

	readonly selected: Row[] = $derived.by(() => this.#selection.of(this.rows));
	readonly selecting = $derived.by(() => this.selected.length > 0);
	readonly selectedUnapproved = $derived.by(() => this.#unapprovedIn(this.selected));
	readonly #shownUnapproved = $derived.by(() =>
		this.filters.filtering ? this.#unapprovedIn(this.rows) : null
	);
	readonly #approvable = $derived.by(() =>
		this.selecting ? this.selectedUnapproved : this.#shownUnapproved
	);
	readonly categorizable = $derived.by(() => this.selected.filter((row) => !keepsItsCategory(row)));
	readonly approvingAll = $derived.by(() => this.#bulkApproval !== null);
	readonly categorizingMany = $derived.by(() => this.#bulkCategorization !== null);
	readonly bulkBlocked = $derived.by(() => this.filters.pending || !this.#rows.ready);
	readonly bulkCategoryBlocked = $derived.by(
		() =>
			this.bulkBlocked ||
			this.categorizable.length === 0 ||
			this.categorizable.length > BULK_CATEGORIZE_LIMIT ||
			this.categorizingMany ||
			this.categorizable.some((row) => this.isBusy(row))
	);
	readonly approveAllBlocked = $derived.by(
		() =>
			this.bulkBlocked ||
			this.approvingAll ||
			(this.#approvable?.length ?? this.#rows.unapprovedCount) === 0 ||
			this.#bulkApproveOverlapsBusy()
	);
	readonly offersApproveAll = $derived.by(
		() => this.approvingAll || this.#approvable !== null || this.#rows.unapprovedCount > 0
	);
	readonly approveAllLabel = $derived.by(() => {
		if (this.selecting) {
			const count = this.selectedUnapproved.length;
			return count === 0 ? 'Approve selected' : `Approve ${String(count)} selected`;
		}
		if (this.#shownUnapproved !== null) {
			const shown = this.#shownUnapproved.length;
			return shown === 0 ? 'Approve shown' : `Approve ${String(shown)} shown`;
		}
		const count = this.#rows.unapprovedCount;
		if (count === 0) return 'Approve all';
		if (count > UNAPPROVED_COUNT_LIMIT)
			return `Approve ${formatUnapprovedCount(UNAPPROVED_COUNT_LIMIT)}`;
		if (count === 1) return 'Approve 1';
		return `Approve all ${formatUnapprovedCount(count)}`;
	});
	readonly bulkChoices: Choices = $derived.by(() => [
		{ value: optionOf({ kind: 'uncategorized' }), label: 'Uncategorized' },
		...categoryChoices(this.#categories.data, this.#available)
	]);

	readonly undoable = $derived.by(() => this.#undo.shown);
	readonly undoBlocked = $derived.by(
		() =>
			this.undoable !== null &&
			touchedBy(this.undoable).some((id) => this.#picked.has(id) || this.#clearing.has(id))
	);

	readonly replacement: readonly TransactionChange[] | undefined = $derived.by(() => {
		if (this.#replacement === null) return undefined;
		const { row, option, other } = this.#replacement;
		const choice = rowChoiceFor(option);
		const movesTo =
			choice?.kind === 'transfer' ? this.#accounts.find(choice.accountId)?.name : undefined;
		return replacementChanges({ ...row, balanceChange: 0 }, other, movesTo);
	});
	readonly removal = $derived.by(() => this.#removal.current);
	readonly removalChanges = $derived.by(() =>
		this.removal === null ? [] : deletionChanges(this.removal.row)
	);
	readonly resolving = $derived.by(() => this.#resolving);

	readonly canShowMore = $derived.by(() => this.#rows.canShowMore);
	readonly loadingMore = $derived.by(() => this.#rows.loadingMore);
	readonly searchesFurther = $derived.by(() => this.#rows.paging === 'search');

	readonly problem = $derived.by(() => {
		if (this.#problem !== '') return this.#problem;
		if (this.filters.payeeFailed) return 'Payee: Unavailable';
		if (this.#rows.failed) return 'Transactions: Unavailable';
		return '';
	});
	readonly needsReload = $derived.by(
		() => this.#problem === '' && (this.filters.payeeFailed || this.#rows.failed)
	);
	readonly announcement = $derived.by(() => this.#announcement);
	readonly receiptShown = $derived.by(
		() => this.#receiptScope === this.filters.key && this.problem === ''
	);
	readonly #incomplete = $derived.by(() => {
		if (this.#rows.failed || this.filters.failed) return '';
		const { paging, loading } = this.#rows;
		if (loading || paging === 'loading' || paging === 'advance' || this.filters.pending)
			return this.#compact.current ? 'Loading…' : 'Loading Transactions…';
		return paging === 'done' ? undefined : '';
	});
	readonly result = $derived.by(() => {
		const count = this.rows.length;
		if (count === 0 && this.#incomplete !== undefined) return this.#incomplete;
		if (this.#rows.bankChangesCut) {
			const listed = countedTransactions(count, this.filters.values);
			return `${listed}, newest ${String(BANK_CHANGE_LIMIT)} only`;
		}
		if (count === 0 && this.filters.args.bankChanges) return '0 bank changes';
		if (count === 0 && this.filters.filtering) return '0 matches';
		if (this.#compact.current) return `${String(count)} shown`;
		const shown = countedTransactions(count, this.filters.values);
		return this.canShowMore ? `${shown} shown, more below` : shown;
	});
	readonly #unselectedNote = $derived.by(() => {
		const count = this.#selection.leftTheList?.count;
		if (count === undefined) return '';
		return `Unselected: ${counted(count, 'Transaction')} not shown`;
	});
	readonly selectionNotes: readonly string[] = $derived.by(() =>
		[
			this.#unselectedNote,
			keptCategoriesNote(this.selected),
			this.categorizable.length > BULK_CATEGORIZE_LIMIT
				? `Categorize limit: ${String(BULK_CATEGORIZE_LIMIT)}`
				: ''
		].filter((note) => note !== '')
	);

	readonly editorFocus: FocusReturn = {
		opener: () => this.#editorOpener(),
		continuation: () => this.focus.neighborOf(this.#editedAt, this.#deleted),
		fallback: mainRegion
	};
	readonly removalFocus: FocusReturn = {
		opener: (opened) => (this.#afterRemoval === undefined ? opened : null),
		continuation: () => this.#afterRemoval,
		fallback: mainRegion
	};
	readonly replacementFocus: FocusReturn = {
		opener: () => this.#replacementOpener,
		fallback: mainRegion
	};

	constructor(accountId: () => AccountId | undefined, compact: MediaQuery) {
		this.#compact = compact;
		this.filters = new RegisterFilters(accountId);
		this.focus = new RegisterFocus(() => this.#listed);
		this.#rows = new RegisterRows(this.filters, {
			onloaded: ({ ids, button }) => {
				if (!this.#destroyed) this.focus.afterLoading(ids, button);
			},
			onarrival: () => {
				this.#settle();
			}
		});
		this.#selection = new SelectionPerScope(() => this.filters.key);
		this.#undo = new RegisterUndo(this.filters, this.#selection);
		this.editor = new TransactionEditor({
			live: (id) => this.rows.find((row) => row._id === id),
			defaultAccountId: () => this.filters.scopeAccountId,
			ondone: (message) => {
				this.#afterEdit(message);
			},
			ondeleted: (transactionId) => (this.#deleted = transactionId)
		});
	}

	mount(): () => void {
		return () => {
			this.#destroyed = true;
			this.filters.destroy();
			this.#undo.destroy();
			clearTimeout(this.#receiptTimeout);
		};
	}

	#settle() {
		this.filters.dropUnoffered();
		if (!this.#rows.ready) return;
		if (this.#selection.settle(this.rows.map((row) => row._id)))
			this.#announce(this.#unselectedNote);
	}

	#unapprovedIn(rows: readonly Row[]) {
		return rows
			.filter((row) => !row.approved)
			.slice(0, UNAPPROVED_COUNT_LIMIT)
			.map((row) => row._id);
	}

	#begin(trackSelection = false) {
		this.#problem = '';
		return this.#undo.begin(trackSelection);
	}

	#announce(message: string) {
		this.#receiptScope = '';
		this.#announcement = this.#announcement === message ? `${message}\u00a0` : message;
		return this.#announcement;
	}

	#withdraw(announced: string) {
		if (this.#announcement === announced) this.#announcement = '';
	}

	#receipt(message: string) {
		this.#announce(message);
		this.#receiptScope = this.filters.key;
		clearTimeout(this.#receiptTimeout);
		this.#receiptTimeout = setTimeout(() => (this.#receiptScope = ''), RECEIPT_MS);
	}

	isLocked(row: Row) {
		if (
			this.#approving.has(row._id) ||
			this.#clearing.has(row._id) ||
			this.#picked.get(row._id)?.phase === 'transfer'
		)
			return true;
		if (this.#bulkCategorization?.has(row._id)) return true;
		const bulk = this.#bulkApproval;
		if (bulk === null) return false;
		if (bulk.ids !== null) return bulk.ids.has(row._id);
		return (
			!row.approved && (bulk.scopeAccountId === undefined || row.accountId === bulk.scopeAccountId)
		);
	}

	isBusy(row: Row) {
		return this.isLocked(row) || this.#picked.has(row._id);
	}

	isApproving(row: Row) {
		const pick = this.#picked.get(row._id);
		return this.#approving.has(row._id) || (pick?.phase === 'category' && pick.approves);
	}

	clearedOf(row: Row) {
		const saving = this.#clearing.get(row._id);
		return { checked: saving?.cleared ?? row.cleared, saving: saving !== undefined };
	}

	categoryOf(row: Row) {
		const pending = this.#picked.get(row._id);
		return {
			saving: pending !== undefined,
			picked: pending?.phase === 'category' ? pending.option : undefined
		};
	}

	#bulkApproveOverlapsBusy() {
		const approvable = this.#approvable;
		if (approvable !== null) {
			return approvable.some(
				(id) =>
					this.#approving.has(id) ||
					this.#bulkCategorization?.has(id) === true ||
					this.#picked.has(id) ||
					this.#clearing.has(id)
			);
		}
		const { scopeAccountId } = this.filters;
		const inScope = (account: AccountId) =>
			scopeAccountId === undefined || account === scopeAccountId;
		const waitsInScope = (target: { accountId: AccountId; approved: boolean }) =>
			!target.approved && inScope(target.accountId);
		return (
			[...this.#approving.values()].some(inScope) ||
			[...(this.#bulkCategorization?.values() ?? [])].some(waitsInScope) ||
			[...this.#clearing.values()].some((target) => inScope(target.accountId)) ||
			[...this.#picked.values()].some(waitsInScope)
		);
	}

	isSelected(id: TransactionId) {
		return this.#selection.has(id);
	}

	select(ids: readonly TransactionId[], picked: boolean) {
		this.#selection.set(ids, picked);
	}

	clearSelection() {
		this.#selection.clear();
		this.#announce('Selection cleared');
		this.focus.start();
	}

	showMore(button: EventTarget | null) {
		this.#rows.showMore(button);
	}

	add() {
		if (this.filters.accountPending) return;
		this.#edited = undefined;
		this.editor.open(undefined);
	}

	edit(row: Row, option?: string) {
		if (this.isBusy(row)) return;
		this.#waitingAtHandOff = undefined;
		this.#deleted = null;
		this.#edited = row;
		this.#editedAt = this.#indexOf(row);
		this.editor.open(row, option);
	}

	#afterEdit(message: string) {
		this.#waitingOnceSaved = this.#waitingAtHandOff;
		this.#waitingAtHandOff = undefined;
		if (this.#edited !== undefined) this.#undo.retiring()([this.#edited._id]);
		this.#announce(message);
	}

	#editorOpener() {
		if (this.#waitingOnceSaved !== undefined) {
			const next = this.focus.nextUnapproved(this.#waitingOnceSaved);
			this.#waitingOnceSaved = undefined;
			return next;
		}
		if (this.#edited === undefined) return this.focus.addButton;
		if (this.#deleted === this.#edited._id) return null;
		return editButtonOf(this.#edited);
	}

	#indexOf(row: Row) {
		return this.#listed.findIndex((other) => other._id === row._id);
	}

	#waitingFrom(at: number) {
		const listed = this.#listed;
		return [...listed.slice(at + 1), ...listed.slice(0, at).reverse()].filter(
			(other) => !other.approved
		);
	}

	choicesFor(row: Row): Choices {
		const saved =
			row.categoryId === null ? undefined : { id: row.categoryId, name: row.categoryName ?? '' };
		return [
			{ value: optionOf({ kind: 'uncategorized' }), label: 'Uncategorized' },
			...categoryChoices(this.#categories.data, this.#available, saved),
			...(row.startingBalance ? [] : transferChoices(rowTransferAccounts(row, this.#accounts.all)))
		];
	}

	rememberingFor(row: Row) {
		if (row.payeeName === null || row.startingBalance) return undefined;
		return {
			...rememberCopy(this.choicesFor(row), row.payeeName, row.rememberedCategoryId),
			defaultChecked: true,
			accepts: (option: string) => rowChoiceFor(option)?.kind === 'category'
		};
	}

	#changeOf({ row, option, remember }: PickedCategory): CategoryChange | undefined {
		const found = rowChoiceFor(option);
		if (found === undefined) return undefined;
		const remembers = remember && found.kind === 'category';
		const unchanged = option === (this.#picked.get(row._id)?.option ?? savedOptionOf(row));
		const approves = !row.approved && found.kind !== 'uncategorized';
		if (unchanged && !approves && (!remembers || option === row.rememberedCategoryId)) {
			return undefined;
		}
		const pending: PendingPick = {
			option,
			accountId: row.accountId,
			approved: row.approved,
			approves,
			phase: row.transfer || found.kind === 'transfer' ? 'lookup' : 'category'
		};
		return { choice: remembers ? { ...found, remember } : found, remembers, pending };
	}

	pickCategory(row: Row, option: string, remember: boolean) {
		if (this.isLocked(row)) return;
		const pick = { row, option, remember };
		const change = this.#changeOf(pick);
		if (change === undefined) return;
		const { choice } = change;
		const other = transferToReplace(row, {
			accountId: row.accountId,
			amount: row.amount,
			...(choice.kind === 'transfer' && { transferAccountId: choice.accountId })
		});
		if (other) {
			this.#replacementOpener = categoryPickerOf(row);
			this.#replacement = { ...pick, other };
			return;
		}
		void this.#saveCategory(row, change);
	}

	keepTransfer() {
		this.#replacement = null;
	}

	replaceTransfer() {
		const replacement = this.#replacement;
		if (!replacement) return;
		this.#replacement = null;
		const change = this.#changeOf(replacement);
		if (change && !this.isLocked(replacement.row))
			void this.#saveCategory(replacement.row, change, replacement.other.expected);
	}

	async #linksAnImport(row: Row, option: string) {
		const choice = rowChoiceFor(option);
		if (choice?.kind !== 'transfer' || row.bankRows.length === 0) return false;
		if (row.transfer?.accountId === choice.accountId) return false;
		const found = await attempt(() =>
			this.#client.query(api.transactions.functions.transferCandidates, {
				transferAccountId: choice.accountId,
				date: row.date,
				amount: row.amount
			})
		);
		return !found.ok || found.value.length > 0;
	}

	async #saveCategory(row: Row, change: CategoryChange, replaceTransfer?: Replacement['expected']) {
		const { choice, pending, remembers } = change;
		const { approves, option } = pending;
		const operation = this.#begin();
		this.#picked.set(row._id, pending);
		const at = this.#indexOf(row);
		const waiting = this.#waitingFrom(at);
		let current = pending;
		if (pending.phase === 'lookup') {
			const handOff = await this.#linksAnImport(row, option);
			if (this.#picked.get(row._id) !== pending) return;
			if (handOff) {
				this.#picked.delete(row._id);
				if (operation.inView()) this.#handOffToEditor(row, option, waiting);
				return;
			}
			current = { ...pending, phase: 'transfer' };
			this.#picked.set(row._id, current);
		}
		const saved = await attempt(() =>
			this.#categorize({
				transactionId: row._id,
				choice,
				...(replaceTransfer ? { replaceTransfer } : {})
			})
		);
		if (saved.ok) operation.retireOverlapping([row._id]);
		if (this.#picked.get(row._id) !== current) return;
		this.#picked.delete(row._id);
		if (!operation.inView()) return;
		if (!saved.ok) {
			this.#problem = errorLabel(saved.error, 'Category change');
			return;
		}
		const payee = payeeOf(row);
		const label = labelOf(this.choicesFor(row), option) ?? 'Category';
		const kept = remembers ? ', remembered' : '';
		this.#receipt(`${approves ? 'Approved ' : ''}${payee} → ${label}${kept}`);
		await tick();
		this.focus.afterPick(row, at, waiting, approves);
	}

	#handOffToEditor(row: Row, option: string, waiting: Row[]) {
		this.edit(row, option);
		if (!row.approved) this.#waitingAtHandOff = waiting;
	}

	async setCleared(row: Row, cleared: boolean) {
		if (this.isBusy(row)) return;
		const operation = this.#begin();
		this.#clearing.set(row._id, { accountId: row.accountId, cleared });
		const changed = await attempt(() => this.#setCleared({ transactionId: row._id, cleared }));
		this.#clearing.delete(row._id);
		if (!operation.inView()) return;
		if (changed.ok) this.#receipt(`${cleared ? 'Cleared' : 'Uncleared'} ${payeeOf(row)}`);
		else this.#problem = errorLabel(changed.error, 'Cleared change');
	}

	async approve(row: Row) {
		if (this.isBusy(row)) return;
		const payee = payeeOf(row);
		this.#approving.set(row._id, row.accountId);
		const operation = this.#begin();
		const button = approveButtonOf(row);
		const waiting = this.#waitingFrom(this.#indexOf(row));
		const announced = this.#announce(`Approving ${payee}`);
		const approved = await attempt(() => this.#approve({ transactionId: row._id }));
		this.#approving.delete(row._id);
		if (!approved.ok) {
			this.#withdraw(announced);
			if (operation.inView()) this.#problem = `Approve failed: ${payee}`;
			return;
		}
		operation.retireOverlapping([row._id]);
		if (
			!operation.claimUndo({
				kind: 'approved',
				transactionIds: [row._id],
				text: `Approved ${payee}`
			})
		) {
			if (operation.inView()) this.#receipt(`Approved ${payee}`);
			else this.#withdraw(announced);
			return;
		}
		if (this.selecting) this.#receipt(`Approved ${payee}`);
		else this.#announce(`Approved ${payee}`);
		await tick();
		if (operation.ownsUndo())
			this.focus.afterApproval(waiting, button, (other) => this.isBusy(other));
	}

	approveFocused(id: string) {
		const row = this.#listed.find((other) => other._id === id);
		if (row === undefined || row.approved || this.isBusy(row)) return false;
		void this.approve(row);
		return true;
	}

	async approveEvery() {
		if (this.approveAllBlocked) return;
		const trigger = this.focus.approveAllButton;
		const operation = this.#begin(true);
		const transactionIds = this.#approvable;
		this.#bulkApproval = {
			scopeAccountId: this.filters.scopeAccountId,
			ids: transactionIds === null ? null : new Set(transactionIds)
		};
		const approved = await attempt(() =>
			transactionIds === null
				? this.#approveAll(this.filters.scope)
				: this.#approveMany({ transactionIds })
		);
		this.#bulkApproval = null;
		if (!approved.ok) {
			if (operation.inView()) this.#problem = 'Approve failed';
			return;
		}
		operation.retireOverlapping(approved.value);
		const text = approvedText(approved.value.length);
		if (!operation.ownsSelection()) {
			if (operation.inView()) this.#announce(text);
			return;
		}
		operation.clearSelection();
		if (!operation.claimUndo({ kind: 'approved', transactionIds: approved.value, text })) {
			this.#announce(text);
			return;
		}
		await tick();
		if (approved.value.length > 0 && operation.ownsUndo()) this.focus.afterApprovingAll(trigger);
	}

	async categorizeSelected(option: string, approveToo: boolean) {
		const choice = rowChoiceFor(option);
		const changing = this.categorizable;
		if (choice === undefined || choice.kind === 'transfer' || this.bulkCategoryBlocked) return;
		const operation = this.#begin(true);
		this.#bulkCategorization = new Map(
			changing.map((row) => [row._id, { accountId: row.accountId, approved: row.approved }])
		);
		const label = labelOf(this.bulkChoices, option) ?? 'Category';
		const saved = await attempt(() =>
			this.#categorizeMany({
				transactionIds: changing.map((row) => row._id),
				categoryId: choice.kind === 'category' ? choice.categoryId : null,
				approve: approveToo
			})
		);
		this.#bulkCategorization = null;
		this.bulkPick = NOTHING_PICKED;
		if (!saved.ok) {
			if (operation.inView()) this.#problem = errorLabel(saved.error, 'Category change');
			return;
		}
		operation.retireOverlapping(saved.value.changes.map((change) => change.transactionId));
		const text = categorizedText(changing.length, label, approveToo);
		if (!operation.ownsSelection()) {
			if (operation.inView()) this.#announce(text);
			return;
		}
		operation.clearSelection();
		if (
			saved.value.changes.length === 0 ||
			!operation.claimUndo({ kind: 'categorized', record: saved.value, label, text })
		) {
			this.#announce(text);
			return;
		}
		await tick();
		if (operation.ownsUndo()) this.focus.undo();
	}

	async undo() {
		if (this.undoBlocked) return;
		const taken = this.#undo.take();
		if (taken === undefined) return;
		this.#problem = '';
		const { entry, operation } = taken;
		const restored = await attempt(async () => {
			if (entry.kind === 'approved') {
				const count = await this.#unapprove({ transactionIds: entry.transactionIds });
				return `${counted(count, 'Transaction')} → Unapproved`;
			}
			const { restored: back, kept } = await this.#undoCategorizeMany(entry.record);
			const putBack = back > 0 || kept === 0 ? [`${counted(back, 'Transaction')} restored`] : [];
			return [...putBack, ...(kept > 0 ? [keptText(entry.label, kept, back)] : [])].join(', ');
		});
		if (!restored.ok) {
			const outcome = taken.putBack();
			if (outcome === 'retired' || !operation.inView()) return;
			this.#problem = 'Undo failed';
			return;
		}
		if (!operation.claimUndo({ kind: 'undone', text: restored.value })) return;
		await tick();
		if (!operation.ownsUndo()) return;
		this.focus.afterUndo(
			touchedBy(entry),
			entry.kind === 'approved' ? approveButtonOf : categoryPickerOf
		);
	}

	async resolve(row: Row, importId: Id<'imports'>, keep: 'bank' | 'mine') {
		(await this.#resolve(row, importId, keep))?.focus();
	}

	async #resolve(row: Row, importId: Id<'imports'>, keep: 'bank' | 'mine') {
		if (this.#resolving) return undefined;
		this.#problem = '';
		const retire = this.#undo.retiring();
		this.#resolving = true;
		const at = this.#indexOf(row);
		const resolved = await attempt(() => this.#resolveBankChange({ importId, keep }));
		this.#resolving = false;
		if (!resolved.ok) {
			this.#problem = errorLabel(resolved.error, 'Bank change');
			return undefined;
		}
		retire([row._id]);
		const payee = payeeOf(row);
		this.#announce(`${payee} → ${keep === 'bank' ? 'Bank version' : 'Unchanged'}`);
		await tick();
		return this.focus.afterResolve(row, at);
	}

	askToRemove(row: Row, importId: Id<'imports'>) {
		this.#afterRemoval = undefined;
		this.#removal.open({ row, importId });
	}

	keepRemoved() {
		this.#removal.dismiss();
	}

	async confirmRemoval() {
		const opening = this.#removal.current;
		if (opening === null) return;
		const removed = await this.#removal.run('save', () =>
			this.#resolve(opening.row, opening.importId, 'bank')
		);
		if (!removed.ok) return;
		this.#afterRemoval = removed.value;
		this.#removal.close(opening);
	}
}
