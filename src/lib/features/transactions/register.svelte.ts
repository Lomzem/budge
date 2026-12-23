import { useConvexClient, useMutation } from 'convex-svelte';
import { tick } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';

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

import { labelOf, rememberCopy } from './categoryChoices';
import { getComposer, type ComposerHost, type EditOutcome } from './composer.svelte';
import { BANK_CHANGE_LIMIT } from './domain/bankChanges';
import { BULK_CATEGORIZE_LIMIT } from './domain/limits';
import { admitsCreated, placeOutgoing } from './domain/outgoingRows';
import {
	applied,
	begin,
	bulkPending,
	emptyOperations,
	hasPending,
	latest,
	locks,
	pendingRows,
	project,
	reconcileOutgoing,
	settle,
	updatePhase,
	type CategorizeChange,
	type Field,
	type OperationChange,
	UNCATEGORIZED_OPTION,
	type OperationId,
	type RowPatch
} from './domain/rowOperations';
import { countedTransactions } from './domain/transactionFilters';
import { formatUnapprovedCount, UNAPPROVED_COUNT_LIMIT } from './domain/unapproved';
import { HeldOrderPerView } from './heldOrder.svelte';
import { groupByPayee } from './payeeGroups';
import { RegisterFilters } from './registerFilters.svelte';
import {
	approveButtonOf,
	categoryPickerOf,
	editButtonOf,
	RegisterFocus
} from './registerFocus.svelte';
import { payeeOf, RegisterRows, type Row } from './registerRows.svelte';
import { RegisterUndo, touchedBy } from './registerUndo.svelte';
import { RowChoices } from './rowChoices.svelte';
import {
	counted,
	keepsItsCategory,
	keptCategoriesNote,
	SelectionPerScope
} from './selection.svelte';
import { deletionChanges, replacementChanges, type TransactionChange } from './transactionChanges';
import { rowChoiceFor, savedOptionOf, transferToReplace, type RowChoice } from './transactionDraft';
import { Triage } from './triage.svelte';

type TransactionId = Id<'transactions'>;
type AccountId = Id<'accounts'>;
type Operation = ReturnType<RegisterUndo['begin']>;
type Replacement = NonNullable<ReturnType<typeof transferToReplace>>;

interface PickedCategory {
	readonly row: Row;
	readonly option: string;
	readonly remember: boolean;
}

export interface CategoryChange {
	readonly choice: RowChoice & { remember?: boolean };
	readonly remembers: boolean;
	readonly change: CategorizeChange;
}

export type CategorySave =
	| { readonly kind: 'saved' | 'handOff' | 'superseded' }
	| { readonly kind: 'refused'; readonly reason: string };

interface CategorySaveOptions {
	readonly hold: boolean;
	readonly replaceTransfer?: Replacement['expected'] | undefined;
	readonly onsend?: (() => void) | undefined;
}

interface PendingEdit {
	readonly row: Row;
	readonly patch: RowPatch;
	readonly retire: ReturnType<RegisterUndo['retiring']>;
}

interface BankRemoval {
	readonly row: Row;
	readonly importId: Id<'imports'>;
}

const NOTHING_PICKED = 'nothing-picked';
const RECEIPT_MS = 3000;
const WAITING = 'Unapproved';
const DONE = 'Approved';

const keyed = (row: Row) => ({ ...row, id: row._id });
const sectionOf = (row: Row) => (row.approved ? DONE : WAITING);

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
	readonly #choices = new RowChoices();
	readonly #available = getAvailableNow();
	readonly #shell = getShellQueries();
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
	readonly triage: Triage;
	readonly #composer = getComposer();
	readonly #rows: RegisterRows;
	readonly #selection: SelectionPerScope;
	readonly #undo: RegisterUndo;
	readonly #held: HeldOrderPerView;
	readonly #compact: MediaQuery;
	#destroyed = false;

	#ops = $state.raw(emptyOperations<TransactionId>());
	bulkPick = $state(NOTHING_PICKED);
	#selectMode = $state(false);
	#bulk: Operation | undefined;
	#bulkSelectVisit = 0;
	#selectVisit = 0;

	#replacement = $state<(PickedCategory & { other: Replacement }) | null>(null);
	#replacementOpener: HTMLElement | undefined;
	readonly #removal = new DialogSession<BankRemoval>();
	#afterRemoval: HTMLElement | undefined;
	#resolving = $state(false);

	#problem = $state('');
	#announcement = $state('');
	#receiptScope = $state('');
	#receiptTimeout: ReturnType<typeof setTimeout> | undefined;

	readonly #edits = new Map<OperationId, PendingEdit>();
	#edited: Row | undefined;
	#editedAt = -1;
	#deleted: TransactionId | null = null;
	#waitingAtHandOff: Row[] | undefined;
	#waitingOnceSaved: Row[] | undefined;

	readonly rows: Row[] = $derived.by(() => this.#rows.all);
	readonly #byId = $derived.by(() => new Map(this.rows.map((row) => [row._id, row])));
	readonly #arranged = $derived.by(() => {
		const { rows } = this;
		const { filtering } = this.filters;
		const sections = filtering
			? [{ label: '', rows }]
			: [WAITING, DONE].map((label) => ({
					label,
					rows: rows.filter((row) => sectionOf(row) === label)
				}));
		return this.#held.arrange(sections, filtering || this.#rows.paging !== 'done');
	});
	readonly #created = $derived.by(() => ({
		...this.filters.scope,
		...this.filters.args,
		payee:
			this.filters.args.payeeId === undefined
				? undefined
				: {
						name: this.filters.payeeOptions.find(({ _id }) => _id === this.filters.args.payeeId)
							?.name
					}
	}));
	readonly #outgoing = $derived.by(() => {
		if (this.filters.byPayee || !this.filters.settled) return [];
		const shown = this.#composer.outgoing.filter((entry) =>
			admitsCreated(this.#created, entry.fingerprint)
		);
		return reconcileOutgoing(shown, this.rows.map(keyed));
	});
	readonly sections = $derived.by(() => {
		const [first, ...rest] = this.#arranged;
		const onlyDone = first?.label === WAITING && first.rows.length === 0;
		const split = onlyDone ? rest.map(({ rows }) => ({ label: '', rows })) : this.#arranged;
		return split.map(({ label, rows }, index) => {
			const shown = rows.map((row) => this.#projected(row));
			const outgoing = index === split.length - 1 ? this.#outgoing : [];
			return {
				label,
				rows: shown,
				placed: placeOutgoing(shown, outgoing, this.#rows.paging === 'done'),
				payees: this.filters.byPayee ? groupByPayee(shown) : []
			};
		});
	});
	readonly #listed = $derived.by(() =>
		this.sections.flatMap((section) =>
			this.filters.byPayee ? section.payees.flatMap((group) => group.rows) : section.rows
		)
	);
	readonly empty = $derived.by(() => this.sections.every((section) => section.placed.length === 0));

	readonly selected: Row[] = $derived.by(() => this.#selection.of(this.rows));
	readonly selectMode = $derived.by(() => this.#selectMode);
	readonly selecting = $derived.by(() => this.#selectMode && this.selected.length > 0);
	readonly selectedUnapproved = $derived.by(() => this.#unapprovedIn(this.selected));
	readonly #shownUnapproved = $derived.by(() =>
		this.filters.filtering ? this.#unapprovedIn(this.rows) : null
	);
	readonly #approvable = $derived.by(() =>
		this.#selectMode ? this.selectedUnapproved : this.#shownUnapproved
	);
	readonly categorizable = $derived.by(() => this.selected.filter((row) => !keepsItsCategory(row)));
	readonly approvingAll = $derived.by(() => bulkPending(this.#ops, 'approve'));
	readonly categorizingMany = $derived.by(() => bulkPending(this.#ops, 'categorize'));
	readonly bulkBlocked = $derived.by(() => this.filters.pending || !this.#rows.ready);
	readonly bulkCategoryBlocked = $derived.by(
		() =>
			this.bulkBlocked ||
			this.categorizable.length === 0 ||
			this.categorizable.length > BULK_CATEGORIZE_LIMIT ||
			this.categorizingMany ||
			this.categorizable.some((row) => hasPending(this.#ops, row._id))
	);
	readonly approveAllBlocked = $derived.by(
		() =>
			this.bulkBlocked ||
			this.approvingAll ||
			(this.#approvable?.length ?? this.#rows.unapprovedCount) === 0 ||
			this.#bulkApproveOverlapsPending()
	);
	readonly offersApproveAll = $derived.by(
		() => this.approvingAll || this.#approvable !== null || this.#rows.unapprovedCount > 0
	);
	readonly approveAllLabel = $derived.by(() => {
		if (this.#selectMode) {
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
	readonly countsReady = $derived.by(() => this.#rows.countsReady);
	readonly unapprovedCount = $derived.by(() => this.#rows.unapprovedCount);
	readonly bankChangeCount = $derived.by(() =>
		this.filters.scopeAccountId === undefined ? (this.#shell.bankChangeCount.data?.count ?? 0) : 0
	);
	readonly #uncategorized = $derived.by(
		() => this.rows.filter((row) => savedOptionOf(row) === UNCATEGORIZED_OPTION).length
	);
	readonly #countsEveryUncategorized = $derived.by(
		() => !this.filters.filtering && this.filters.scopeAccountId === undefined
	);
	readonly offersTriage = $derived.by(() => {
		const { args } = this.filters;
		if (this.#selectMode || args.categoryId !== undefined || args.bankChanges) return false;
		return this.#countsEveryUncategorized
			? this.#available.uncategorizedCount > 0
			: this.#uncategorized > 0;
	});
	readonly triageLabel = $derived.by(() => {
		if (this.#countsEveryUncategorized)
			return `Categorize ${formatUnapprovedCount(this.#available.uncategorizedCount)}`;
		if (!this.filters.filtering || this.#rows.paging !== 'done') return 'Categorize';
		return `Categorize ${String(this.#uncategorized)}`;
	});
	readonly bulkChoices = $derived.by(() => this.#choices.categories);

	readonly undoable = $derived.by(() => this.#undo.shown);
	readonly undoBlocked = $derived.by(() => {
		if (this.undoable === null) return false;
		const pending = pendingRows(this.#ops);
		return touchedBy(this.undoable).some((id) => pending.has(id));
	});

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
		if (count > 0 && !this.filters.filtering) return '';
		const shown = countedTransactions(count, this.filters.values);
		return this.canShowMore && !this.#compact.current ? `${shown} shown, more below` : shown;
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

	readonly #editorFocus: FocusReturn = {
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
				if (this.#destroyed) return;
				const added = ids.filter((id) => !this.#held.has(id));
				this.focus.afterLoading(added, button);
			},
			onarrival: () => {
				this.#settle();
			}
		});
		this.#selection = new SelectionPerScope(() => this.filters.key);
		this.#undo = new RegisterUndo(this.filters, this.#selection);
		this.#held = new HeldOrderPerView(this.filters);
		this.triage = new Triage({
			filters: this.filters,
			loaded: () => this.rows,
			projected: (row) => this.#projected(row),
			movesAccounts: (row) => this.#pick(row)?.phase === 'transfer',
			editing: () => this.#composer.editing,
			categoryChange: (pick) => this.categoryChange(pick),
			isPickerLocked: (row) => this.isPickerLocked(row),
			choicesFor: (row) => this.choicesFor(row),
			rememberingFor: (row) => this.rememberingFor(row),
			saveCategory: (row, change, options) => this.saveCategory(row, change, options),
			edit: (row, option) => {
				this.edit(row, option);
			},
			onopen: () => {
				this.#problem = '';
				this.clearHeldOrder();
			},
			onfinish: (categorized) => {
				if (categorized > 0) this.#receipt(`${counted(categorized, 'Transaction')} categorized`);
			},
			onproblem: (problem) => {
				if (!this.#destroyed) this.#problem = problem;
			},
			returnTo: () => this.focus.approveAllButton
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

	attach(): () => void {
		const accountId = () => this.#knownAccountId();
		const savedIds = () => new Set(this.#byId.keys());
		const host: ComposerHost = {
			get accountId() {
				return accountId();
			},
			get savedIds() {
				return savedIds();
			},
			returnFocus: this.#editorFocus,
			live: (id) => {
				const row = this.#byId.get(id);
				return row ? this.#projected(row) : this.triage.find(id);
			},
			setCleared: (row, checked) => void this.setCleared(row, checked),
			onOptimisticEdit: (row, patch) => this.#beginEdit(row, patch),
			onSettleEdit: (id, outcome) => {
				this.#settleEdit(id, outcome);
			},
			onadded: (created) => {
				if (admitsCreated(this.#created, created)) this.#announce('Transaction added');
				else this.#receipt('Transaction added');
			},
			ondone: (message, row) => {
				if (row === undefined) {
					this.#announce(message);
					return;
				}
				this.#handOffDone();
				this.#undo.retiring()([row._id]);
				this.#held.release(row._id);
				this.#announce(message);
			},
			ondeleted: (transactionId) => {
				this.#deleted = transactionId;
				this.#held.release(transactionId);
				this.triage.forget(transactionId);
			}
		};
		return this.#composer.attach(host);
	}

	#settle() {
		this.filters.dropUnoffered();
		if (!this.#rows.ready) return;
		if (this.#selection.settle(this.rows.map((row) => row._id)))
			this.#announce(this.#unselectedNote);
		this.triage.settle();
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

	#projected(row: Row): Row {
		const plain = keyed(row);
		const shown = project(this.#ops, plain);
		return shown === plain ? row : shown;
	}

	#pick(row: Row): CategorizeChange | undefined {
		const change = latest(this.#ops, row._id, 'category')?.change;
		return change?.kind === 'categorize' ? change : undefined;
	}

	#start(row: Row, change: OperationChange): OperationId {
		const target = { kind: 'rows' as const, ids: new Set([row._id]) };
		const [ops, id] = begin(this.#ops, target, change);
		this.#ops = ops;
		return id;
	}

	#confirm(rows: readonly TransactionId[], id: OperationId, change: OperationChange) {
		this.#ops = settle(this.#ops, id, 'confirmed');
		const movesAccounts = change.kind === 'categorize' && change.phase !== 'category';
		for (const row of rows)
			this.#held.update(row, (snapshot) =>
				movesAccounts ? undefined : applied(keyed(snapshot), change)
			);
	}

	#refuse(row: Row, id: OperationId, startedHold: boolean) {
		this.#ops = settle(this.#ops, id, 'refused');
		if (startedHold && !hasPending(this.#ops, row._id)) this.#held.release(row._id);
	}

	#hold(row: Row) {
		const saved = this.#byId.get(row._id) ?? this.#held.snapshotOf(row._id) ?? row;
		return this.#held.hold(saved, this.#arranged);
	}

	clearHeldOrder() {
		this.#held.clear();
	}

	isHeld(row: Row) {
		return this.#held.has(row._id);
	}

	hasLeft(row: Row) {
		return !this.#byId.has(row._id);
	}

	isBusy(row: Row) {
		return locks(this.#ops, { id: row._id, accountId: row.accountId, approved: row.approved });
	}

	isPickerLocked(row: Row) {
		return this.isBusy(row) && this.#pick(row)?.phase !== 'lookup';
	}

	isSaving(row: Row, field?: Field) {
		if (field === undefined) return this.isBusy(row) || pendingRows(this.#ops).has(row._id);
		return latest(this.#ops, row._id, field)?.confirmed === false;
	}

	#bulkApproveOverlapsPending() {
		const approvable = this.#approvable;
		if (approvable !== null) return approvable.some((id) => hasPending(this.#ops, id));
		return [...pendingRows(this.#ops)].some((id) => this.#byId.get(id)?.approved !== true);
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
		this.focus.selecting();
	}

	async startSelecting() {
		this.#selectVisit += 1;
		this.#selectMode = true;
		await tick();
		this.focus.selecting();
	}

	async stopSelecting() {
		if (!this.#selectMode) return;
		this.#selectMode = false;
		if (!this.#bulk?.ownsSelection()) this.#selection.clear();
		await tick();
		this.focus.selecting();
	}

	#finishSelecting(operation: Operation) {
		operation.clearSelection();
		if (this.#bulk === operation && this.#bulkSelectVisit === this.#selectVisit)
			this.#selectMode = false;
	}

	#beginBulk(operation: Operation) {
		this.#bulk = operation;
		this.#bulkSelectVisit = this.#selectVisit;
	}

	showMore(button: EventTarget | null) {
		this.#rows.showMore(button);
	}

	add() {
		if (!this.filters.accountPending) this.#composer.add();
	}

	edit(row: Row, option?: string) {
		if (this.#destroyed || this.isBusy(row)) return;
		this.#waitingAtHandOff = undefined;
		this.#deleted = null;
		this.#edited = row;
		this.#editedAt = this.#indexOf(row);
		this.#composer.edit(row, option);
	}

	#beginEdit(row: Row, patch: RowPatch) {
		this.#problem = '';
		this.#handOffDone();
		const id = this.#start(row, { kind: 'edit', patch });
		this.#edits.set(id, { row, patch, retire: this.#undo.retiring() });
		this.triage.settle();
		return id;
	}

	#settleEdit(id: OperationId, outcome: EditOutcome) {
		const edit = this.#edits.get(id);
		if (edit === undefined || this.#destroyed) return;
		this.#edits.delete(id);
		const { row, patch, retire } = edit;
		if (outcome.kind === 'refused') {
			this.#refuse(row, id, false);
			this.triage.settle();
			return;
		}
		retire([row._id]);
		this.#confirm([row._id], id, { kind: 'edit', patch });
		this.#held.release(row._id);
		this.#announce(outcome.message);
	}

	#handOffDone() {
		this.#waitingOnceSaved = this.#waitingAtHandOff;
		this.#waitingAtHandOff = undefined;
	}

	#editorOpener() {
		if (this.#waitingOnceSaved !== undefined) {
			const next = this.focus.nextUnapproved(this.#waitingOnceSaved);
			this.#waitingOnceSaved = undefined;
			return next;
		}
		if (this.#deleted !== null && this.#deleted === this.#edited?._id) return null;
		return editButtonOf(this.#edited);
	}

	#knownAccountId() {
		const { scopeAccountId, accountPending, values } = this.filters;
		return (
			scopeAccountId ?? (accountPending ? this.#accounts.find(values.accountId)?._id : undefined)
		);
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
		return this.#choices.for(row);
	}

	rememberingFor(row: Row) {
		if (row.payeeName === null || row.startingBalance) return undefined;
		return {
			...rememberCopy(this.choicesFor(row), row.payeeName, row.rememberedCategoryId),
			defaultChecked: true,
			accepts: (option: string) => rowChoiceFor(option)?.kind === 'category'
		};
	}

	#isSettledOn(row: Row, option: string, remembers: boolean) {
		const shown = this.#pick(row)?.option ?? savedOptionOf(row);
		return option === shown && (!remembers || option === row.rememberedCategoryId);
	}

	categoryChange({ row, option, remember }: PickedCategory): CategoryChange | undefined {
		const choice = rowChoiceFor(option);
		if (choice === undefined) return undefined;
		const remembers = remember && choice.kind === 'category';
		const categorizes = choice.kind !== 'uncategorized';
		if (this.#isSettledOn(row, option, remembers) && (row.approved || !categorizes))
			return undefined;
		const saved = this.#byId.get(row._id) ?? row;
		return {
			choice: remembers ? { ...choice, remember } : choice,
			remembers,
			change: {
				kind: 'categorize',
				option,
				categoryLabel: labelOf(this.choicesFor(row), option) ?? 'Category',
				approves: !saved.approved && categorizes,
				phase: row.transfer || choice.kind === 'transfer' ? 'lookup' : 'category'
			}
		};
	}

	pickCategory(row: Row, option: string, remember: boolean) {
		if (this.isPickerLocked(row)) return;
		const pick = { row, option, remember };
		const change = this.categoryChange(pick);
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
		void this.#categorizeRow(row, change);
	}

	keepTransfer() {
		this.#replacement = null;
	}

	replaceTransfer() {
		const replacement = this.#replacement;
		if (!replacement) return;
		this.#replacement = null;
		const change = this.categoryChange(replacement);
		if (change && !this.isPickerLocked(replacement.row))
			void this.#categorizeRow(replacement.row, change, replacement.other.expected);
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

	async #categorizeRow(
		row: Row,
		picked: CategoryChange,
		replaceTransfer?: Replacement['expected']
	) {
		const operation = this.#begin();
		const at = this.#indexOf(row);
		const waiting = this.#waitingFrom(at);
		const result = await this.saveCategory(row, picked, { hold: true, replaceTransfer });
		if (result.kind === 'superseded') return;
		if (result.kind === 'refused') {
			this.#surface(operation, row, result.reason);
			return;
		}
		if (!operation.inView()) return;
		const { approves, categoryLabel, option } = picked.change;
		if (result.kind === 'handOff') {
			this.#handOffToEditor(row, option, waiting);
			return;
		}
		const kept = picked.remembers ? ', remembered' : '';
		this.#receipt(`${approves ? 'Approved ' : ''}${payeeOf(row)} → ${categoryLabel}${kept}`);
		await tick();
		this.focus.afterPick(row, at, waiting, approves);
	}

	async saveCategory(
		row: Row,
		{ choice, change }: CategoryChange,
		{ hold, replaceTransfer, onsend }: CategorySaveOptions
	): Promise<CategorySave> {
		const retire = this.#undo.retiring();
		const id = this.#start(row, change);
		const superseded = () => latest(this.#ops, row._id, 'category')?.id !== id;
		let sent = change;
		if (change.phase === 'lookup') {
			const handOff = await this.#linksAnImport(row, change.option);
			if (superseded()) return { kind: 'superseded' };
			if (handOff) {
				this.#ops = settle(this.#ops, id, 'abandoned');
				return { kind: 'handOff' };
			}
			sent = { ...change, phase: 'transfer' };
			this.#ops = updatePhase(this.#ops, id, 'transfer');
		}
		onsend?.();
		const startedHold = hold && this.#hold(row);
		const saved = await attempt(() =>
			this.#categorize({
				transactionId: row._id,
				choice,
				...(replaceTransfer ? { replaceTransfer } : {})
			})
		);
		const outcome = superseded() ? { kind: 'superseded' as const } : undefined;
		if (!saved.ok) {
			this.#refuse(row, id, startedHold);
			return outcome ?? { kind: 'refused', reason: errorLabel(saved.error, 'Category change') };
		}
		retire([row._id]);
		this.#confirm([row._id], id, sent);
		return outcome ?? { kind: 'saved' };
	}

	#surface(operation: Operation, row: Row, problem: string) {
		if (this.#destroyed) return;
		this.#problem = operation.inView() ? problem : `${payeeOf(row)}: ${problem}`;
	}

	#handOffToEditor(row: Row, option: string, waiting: Row[]) {
		this.edit(row, option);
		if (!row.approved) this.#waitingAtHandOff = waiting;
	}

	async setCleared(row: Row, checked: boolean) {
		if (this.isBusy(row)) return;
		const operation = this.#begin();
		const change = { kind: 'cleared' as const, checked };
		const id = this.#start(row, change);
		const changed = await attempt(() =>
			this.#setCleared({ transactionId: row._id, cleared: checked })
		);
		const superseded = latest(this.#ops, row._id, 'cleared')?.id !== id;
		if (changed.ok) this.#confirm([row._id], id, change);
		else this.#refuse(row, id, false);
		if (superseded) return;
		if (!changed.ok) this.#surface(operation, row, errorLabel(changed.error, 'Cleared change'));
		else if (operation.inView())
			this.#receipt(`${checked ? 'Cleared' : 'Uncleared'} ${payeeOf(row)}`);
	}

	async approve(row: Row) {
		if (row.approved || this.isBusy(row) || this.hasLeft(row)) return;
		const payee = payeeOf(row);
		const operation = this.#begin();
		const button = approveButtonOf(row);
		const waiting = this.#waitingFrom(this.#indexOf(row));
		const startedHold = this.#hold(row);
		const id = this.#start(row, { kind: 'approve' });
		const announced = this.#announce(`Approving ${payee}`);
		const approved = await attempt(() => this.#approve({ transactionId: row._id }));
		if (!approved.ok) {
			this.#refuse(row, id, startedHold);
			this.#withdraw(announced);
			if (!this.#destroyed) this.#problem = `Approve failed: ${payee}`;
			await tick();
			if (operation.inView()) this.focus.afterRefusal(row);
			return;
		}
		this.#confirm([row._id], id, { kind: 'approve' });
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
		if (row === undefined || row.approved || this.isBusy(row) || this.hasLeft(row)) return false;
		void this.approve(row);
		return true;
	}

	async approveEvery() {
		if (this.approveAllBlocked) return;
		const trigger = this.focus.approveAllButton;
		const operation = this.#begin(true);
		const transactionIds = this.#approvable;
		if (this.#selectMode) this.#beginBulk(operation);
		const change = { kind: 'approve' as const };
		const [ops, id] = begin(
			this.#ops,
			transactionIds === null
				? { kind: 'scope', accountId: this.filters.scopeAccountId }
				: { kind: 'selection', ids: new Set(transactionIds) },
			change
		);
		this.#ops = ops;
		const approved = await attempt(() =>
			transactionIds === null
				? this.#approveAll(this.filters.scope)
				: this.#approveMany({ transactionIds })
		);
		if (!approved.ok) {
			this.#ops = settle(this.#ops, id, 'refused');
			this.#bulk = undefined;
			if (operation.inView()) this.#problem = 'Approve failed';
			return;
		}
		this.#confirm(transactionIds ?? approved.value, id, change);
		operation.retireOverlapping(approved.value);
		const text = approvedText(approved.value.length);
		if (!operation.ownsSelection()) {
			if (operation.inView()) this.#announce(text);
			return;
		}
		this.#finishSelecting(operation);
		const undoable = operation.claimUndo({
			kind: 'approved',
			transactionIds: approved.value,
			text
		});
		if (!undoable) this.#announce(text);
		await tick();
		if (undoable && approved.value.length > 0 && operation.ownsUndo())
			this.focus.afterApprovingAll(trigger);
		this.focus.afterSelecting();
	}

	async categorizeSelected(option: string, approveToo: boolean) {
		const choice = rowChoiceFor(option);
		const changing = this.categorizable;
		const transactionIds = changing.map((row) => row._id);
		if (choice === undefined || choice.kind === 'transfer' || this.bulkCategoryBlocked) return;
		const operation = this.#begin(true);
		this.#beginBulk(operation);
		const label = labelOf(this.bulkChoices, option) ?? 'Category';
		const change: CategorizeChange = {
			kind: 'categorize',
			option,
			categoryLabel: label,
			approves: approveToo,
			phase: 'category'
		};
		const [ops, id] = begin(this.#ops, { kind: 'selection', ids: new Set(transactionIds) }, change);
		this.#ops = ops;
		const saved = await attempt(() =>
			this.#categorizeMany({
				transactionIds,
				categoryId: choice.kind === 'category' ? choice.categoryId : null,
				approve: approveToo
			})
		);
		this.bulkPick = NOTHING_PICKED;
		if (!saved.ok) {
			this.#ops = settle(this.#ops, id, 'refused');
			this.#bulk = undefined;
			if (operation.inView()) this.#problem = errorLabel(saved.error, 'Category change');
			return;
		}
		this.#confirm(transactionIds, id, change);
		operation.retireOverlapping(saved.value.changes.map(({ transactionId }) => transactionId));
		const text = categorizedText(changing.length, label, approveToo);
		if (!operation.ownsSelection()) {
			if (operation.inView()) this.#announce(text);
			return;
		}
		this.#finishSelecting(operation);
		const undoable =
			saved.value.changes.length > 0 &&
			operation.claimUndo({ kind: 'categorized', record: saved.value, label, text });
		if (!undoable) this.#announce(text);
		await tick();
		if (undoable && operation.ownsUndo()) this.focus.undo();
		this.focus.afterSelecting();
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
		this.#held.release(row._id);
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
