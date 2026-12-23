import type { FunctionReturnType } from 'convex/server';
import { useMutation, useQuery } from 'convex-svelte';
import { tick } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { getAccounts } from '$lib/features/accounts';
import { getAvailableNow } from '$lib/features/budget';
import { getShellQueries } from '$lib/features/shell';
import type { Choices } from '$lib/shared/choices';
import { DialogSession } from '$lib/shared/dialogSession.svelte';
import { localIsoDate } from '$lib/shared/domain/date';
import { errorLabel, thrownErrorLabel } from '$lib/shared/errorLabel';

import { categoryChoices, labelOf, rememberCopy, transferChoices } from './categoryChoices';
import { SPLIT_LINE_LIMIT } from './domain/limits';
import type { Row } from './registerRows.svelte';
import { replacementChanges, type TransactionChange } from './transactionChanges';
import {
	addLine,
	choose,
	chooseLink,
	fillRemainder,
	followSaved,
	linkQuery,
	lookupOf,
	memoryQuery,
	openDraft,
	optionOf,
	removeLine,
	savedCategoryOf,
	transactionEdit,
	transactionUnlock,
	transferBalanceChange,
	view,
	type Draft,
	type Field,
	type Fields,
	type Line,
	type Lookup,
	type World
} from './transactionDraft';

type Candidates = FunctionReturnType<typeof api.transactions.functions.transferCandidates>;
type Edit = ReturnType<typeof transactionEdit>['edit'];
type Kept = Pick<Draft, 'accountId' | 'date'>;
type Then = 'close' | 'addAnother';

export type DraftFields = Pick<
	Draft,
	'accountId' | 'date' | 'payee' | 'direction' | 'amount' | 'memo' | 'remember'
>;
export type FocusTarget = Field | { readonly kind: 'payee' };
export type Confirmation =
	| {
			readonly kind: 'replaceTransfer';
			readonly changes: readonly TransactionChange[];
	  }
	| { readonly kind: 'removeSplit'; readonly lineCount: number }
	| { readonly kind: 'delete' | 'unlock' | 'discard' }
	| { readonly kind: 'removeWithBank'; readonly importId: Id<'imports'> };

interface Problem {
	readonly message: string;
	readonly field?: Field | undefined;
}

const NO_PROBLEM: Problem = { message: '' };

export class TransactionEditor {
	readonly #accounts = getAccounts();
	readonly #categories = getShellQueries().categories;
	readonly #available = getAvailableNow();
	readonly #create = useMutation(api.transactions.functions.create);
	readonly #update = useMutation(api.transactions.functions.update);
	readonly #remove = useMutation(api.transactions.functions.remove);
	readonly #approve = useMutation(api.transactions.functions.approve);
	readonly #unmatch = useMutation(api.imports.functions.unmatch);
	readonly #resolveBankChange = useMutation(api.imports.functions.resolveBankChange);
	readonly #unlock = useMutation(api.transactions.functions.unlock);
	readonly #payeeMemory;
	readonly #linkCandidates;

	readonly #live: (transactionId: Id<'transactions'>) => Row | undefined;
	readonly #defaultAccountId: () => Id<'accounts'> | undefined;
	readonly #ondone: (message: string) => void;
	readonly #ondeleted: (transactionId: Id<'transactions'>) => void;
	readonly #session = new DialogSession<object, 'write'>();
	readonly #memosShown = new SvelteSet<number | undefined>();
	#open = $state(false);
	#opened = $state.raw<Row | undefined>();
	#typed: Draft = $state.raw(
		openDraft({ saved: undefined, defaultAccountId: undefined, accounts: [], today: '' })
	);
	#untouched: Draft = $state.raw(this.#typed);
	#problem = $state.raw<Problem | 'draft'>(NO_PROBLEM);
	#problemBeforeEdit: Problem = $state.raw(NO_PROBLEM);
	#confirmation = $state.raw<Confirmation | null>(null);
	#replacing = $state.raw<{ edit: Edit; candidates: Lookup<Candidates> } | null>(null);
	#actedOn = $state.raw<Row | undefined>();
	#changingAccount = $state(false);
	#unlocked = $state(false);
	#retrying = $state(false);

	readonly transaction: Row | undefined = $derived.by(
		() => this.#opened && (this.#live(this.#opened._id) ?? this.#opened)
	);
	readonly saving = $derived.by(() => this.#session.pending('write'));
	readonly #draft = $derived.by(() => this.#following(this.#typed));
	readonly #changed = $derived.by(
		() => JSON.stringify(this.#draft) !== JSON.stringify(this.#following(this.#untouched))
	);
	readonly #world: World = $derived.by(() => ({
		saved: this.transaction,
		accounts: this.#accounts.all,
		categories: lookupOf(this.#categories),
		payeeMemory: lookupOf(this.#payeeMemory)
	}));
	readonly #candidates = $derived.by(
		() => this.#replacing?.candidates ?? lookupOf(this.#linkCandidates)
	);
	readonly #view = $derived.by(() => view(this.#draft, this.#world, this.#candidates));
	readonly #shownProblem: Problem = $derived.by(() => {
		if (this.#problem !== 'draft') return this.#problem;
		const { payload } = this.#view;
		if (payload.kind === 'waiting') return this.#problemBeforeEdit;
		return payload.kind === 'invalid' ? payload : NO_PROBLEM;
	});

	readonly fields: Readonly<DraftFields> = $derived.by(() => this.#draft);
	readonly lines: readonly Readonly<Line>[] = $derived.by(() => this.#draft.lines);
	readonly selection = $derived.by(() => this.#view.selection);
	readonly option = $derived.by(() => optionOf(this.selection));
	readonly transfer = $derived.by(() => this.#view.transfer);
	readonly waiting = $derived.by(() => this.#view.payload.kind === 'waiting');
	readonly error = $derived.by(() => this.#shownProblem.message);
	readonly invalidField = $derived.by(() => this.#shownProblem.field);
	readonly confirmation = $derived.by(() => this.#confirmation);
	readonly unlocked = $derived.by(() => this.#unlocked);

	readonly accountName = $derived.by(
		() => this.#accounts.all.find((account) => account._id === this.fields.accountId)?.name ?? ''
	);
	readonly accountChoices: Choices = $derived.by(() =>
		this.#accounts.all.map((account) => ({ value: account._id, label: account.name }))
	);
	readonly locked = $derived.by(() => this.transaction?.reconciled === true);
	readonly startingBalance = $derived.by(() => this.transaction?.startingBalance === true);
	readonly startsAtPayee = $derived.by(
		() => this.transaction === undefined && this.#defaultAccountId() !== undefined
	);
	readonly accountShownAsContext = $derived.by(
		() => this.startsAtPayee && !this.#changingAccount && this.invalidField?.kind !== 'account'
	);
	readonly approvesWithoutEdits = $derived.by(
		() => this.transaction?.approved === false && !this.#changed
	);
	readonly submitLabel = $derived.by(() => {
		if (this.approvesWithoutEdits) return 'Approve';
		return this.transaction?.approved === false ? 'Save & approve' : 'Save';
	});
	readonly bankChange = $derived.by(() => {
		const row = this.saving || !this.#open ? this.#actedOn : this.transaction;
		const flagged = row?.bankRows.filter((bankRow) => bankRow.state !== 'linked') ?? [];
		return row === undefined || flagged.length === 0 ? undefined : { row, flagged };
	});

	readonly choices: Choices = $derived.by(() => [
		{ value: optionOf({ kind: 'uncategorized' }), label: 'Uncategorized' },
		...(this.startingBalance
			? []
			: [{ value: optionOf({ kind: 'split' }), label: 'Split across Categories' }]),
		...this.lineChoices(this.transaction?.categoryId ?? ''),
		...(this.startingBalance ? [] : transferChoices(this.#view.transferAccounts))
	]);
	readonly remembering = $derived.by(() => {
		const offer = this.#view.remembering;
		if (offer === undefined) return undefined;
		if (offer.already) {
			const label = labelOf(this.choices, this.option) ?? 'This Category';
			return { already: true as const, payee: offer.payee, label };
		}
		return {
			already: false as const,
			...rememberCopy(this.choices, offer.payee, offer.remembered)
		};
	});
	readonly split = $derived.by(() => {
		const blanks = this.lines.filter((line) => line.amount.trim() === '');
		const { remainder } = this.#view;
		return {
			remainder,
			complete: remainder === 0 && blanks.length === 0,
			fillable:
				blanks.length === 1 && remainder !== undefined && remainder !== 0 ? blanks[0] : undefined,
			canAdd: this.lines.length < SPLIT_LINE_LIMIT,
			canRemove: this.lines.length > 2
		};
	});
	readonly transferSummary = $derived.by(() => {
		const { payload, transferAccounts } = this.#view;
		if (this.selection.kind !== 'transfer' || payload.kind !== 'ready') return undefined;
		const { fields } = payload;
		const other = transferAccounts.find((account) => account._id === fields.transferAccountId);
		const amount = -fields.amount;
		return {
			accountName: other?.name,
			amount,
			date: fields.date,
			balanceChange: other ? transferBalanceChange(this.transaction, fields, other._id) : amount,
			replacesImport: fields.transferTransactionId !== undefined
		};
	});
	readonly transferError = $derived.by(() =>
		thrownErrorLabel(this.#linkCandidates.error, 'Import match')
	);

	constructor(options: {
		readonly live: (transactionId: Id<'transactions'>) => Row | undefined;
		readonly defaultAccountId: () => Id<'accounts'> | undefined;
		readonly ondone: (message: string) => void;
		readonly ondeleted: (transactionId: Id<'transactions'>) => void;
	}) {
		this.#live = options.live;
		this.#defaultAccountId = options.defaultAccountId;
		this.#ondone = options.ondone;
		this.#ondeleted = options.ondeleted;
		this.#payeeMemory = useQuery(
			api.payees.functions.lastCategory,
			() => (this.#open ? memoryQuery(this.#draft) : undefined) ?? 'skip'
		);
		this.#linkCandidates = useQuery(
			api.transactions.functions.transferCandidates,
			() =>
				(this.#open && !this.#retrying ? linkQuery(this.#draft, this.#world) : undefined) ?? 'skip'
		);
	}

	get isOpen() {
		return this.#open;
	}

	open(transaction: Row | undefined, preset?: string) {
		this.#opened = transaction;
		this.#start();
		if (preset !== undefined) this.#typed = choose(this.#draft, preset, this.#world);
		this.#open = true;
	}

	requestOpen(next: boolean) {
		if (next) return;
		if (this.#open && !this.saving && this.#changed) this.ask({ kind: 'discard' });
		else this.#close();
	}

	#start(kept?: Kept) {
		this.#session.open({});
		this.#problem = NO_PROBLEM;
		this.#unlocked = false;
		this.#typed = {
			...openDraft({
				saved: this.transaction,
				defaultAccountId: this.#defaultAccountId(),
				accounts: this.#accounts.all,
				today: localIsoDate(new Date())
			}),
			...kept
		};
		this.#untouched = this.#typed;
		this.#changingAccount = false;
		this.#memosShown.clear();
		if (this.#typed.memo !== '') this.#memosShown.add(undefined);
		for (const line of this.#typed.lines) if (line.memo !== '') this.#memosShown.add(line.key);
	}

	#close() {
		if (!this.saving) this.#actedOn = this.transaction;
		this.#open = false;
	}

	#following(draft: Draft) {
		return this.transaction === undefined ? draft : followSaved(draft, this.transaction);
	}

	#apply(draft: Draft) {
		this.#problemBeforeEdit = this.#shownProblem;
		this.#typed = draft;
	}

	edit(fields: Partial<DraftFields>) {
		this.#apply({ ...this.#draft, ...fields });
		if (fields.date === undefined || this.#problem === 'draft') return;
		if (this.#problem.field?.kind === 'date') this.#problem = NO_PROBLEM;
	}

	editLine(key: number, change: Partial<Omit<Line, 'key'>>) {
		const lines = this.lines.map((line) => (line.key === key ? { ...line, ...change } : line));
		this.#apply({ ...this.#draft, lines });
	}

	choose(option: string) {
		this.#apply(choose(this.#draft, option, this.#world));
	}

	chooseLink(link: string) {
		this.#apply(chooseLink(this.#draft, link));
	}

	startSplit() {
		const fresh = this.lines.length === 0;
		this.choose(optionOf({ kind: 'split' }));
		const [first] = this.lines;
		if (first === undefined) return undefined;
		const picks = fresh && first.categoryId === '';
		const kind = picks || !fresh ? ('lineCategory' as const) : ('lineAmount' as const);
		return { field: { kind, key: first.key }, picks };
	}

	addLine(): FocusTarget | undefined {
		if (!this.split.canAdd) return undefined;
		this.#problem = NO_PROBLEM;
		this.#apply(addLine(this.#draft));
		const added = this.lines.at(-1);
		return added && { kind: 'lineCategory', key: added.key };
	}

	removeLine(key: number): FocusTarget | undefined {
		const index = this.lines.findIndex((line) => line.key === key);
		this.#apply(removeLine(this.#draft, key));
		const next = this.lines[Math.min(index, this.lines.length - 1)];
		return next && { kind: 'lineCategory', key: next.key };
	}

	fillRemainder(key: number) {
		this.#apply(fillRemainder(this.#draft, key));
	}

	lineChoices(categoryId: string): Choices {
		return categoryChoices(
			this.#categories.data,
			this.#available,
			savedCategoryOf(this.transaction, categoryId)
		);
	}

	memoShown(lineKey?: number) {
		return this.#memosShown.has(lineKey);
	}

	showMemo(lineKey?: number) {
		this.#memosShown.add(lineKey);
	}

	changeAccount() {
		this.#changingAccount = true;
	}

	async retryTransfer() {
		this.#retrying = true;
		await tick();
		this.#retrying = false;
	}

	payeeRenamed(payeeId: Id<'payees'>, name: string) {
		const renamesSaved = this.transaction?.payeeId === payeeId;
		const { filledFrom } = this.#draft;
		this.#rebase(renamesSaved, {
			...this.#draft,
			payee: name,
			filledFrom: filledFrom && renamesSaved ? { ...filledFrom, payeeName: name } : filledFrom
		});
		this.#ondone('Payee renamed');
	}

	#rebase(savedToo: boolean, draft: Draft) {
		const untouched = savedToo && !this.#changed;
		this.#apply(draft);
		if (untouched) this.#untouched = draft;
	}

	ask(confirmation: Confirmation) {
		this.#confirmation = confirmation;
	}

	keep() {
		this.#confirmation = null;
		this.#replacing = null;
	}

	confirm(): Promise<FocusTarget | undefined> {
		const confirmation = this.#confirmation;
		switch (confirmation?.kind) {
			case 'replaceTransfer':
			case 'removeSplit':
				return this.#replace();
			case 'delete':
				return this.#delete();
			case 'unlock':
				return this.#unlockSaved();
			case 'removeWithBank':
				return this.resolveBankRow(confirmation.importId, 'bank');
			case 'discard':
				this.keep();
				this.#close();
				return Promise.resolve(undefined);
			case undefined:
				return Promise.resolve(undefined);
		}
	}

	submit(): Promise<FocusTarget | undefined> {
		return this.approvesWithoutEdits ? this.#approveSaved() : this.save('close');
	}

	async save(then: Then): Promise<FocusTarget | undefined> {
		const { payload } = this.#view;
		if (this.saving || payload.kind === 'waiting') return undefined;
		if (payload.kind === 'invalid') {
			this.#problem = 'draft';
			return payload.field;
		}
		const { fields } = payload;
		const { filledFrom } = this.#draft;
		if (filledFrom === null) return this.#saveFields(then, fields);
		const { edit, other } = transactionEdit(filledFrom, fields);
		if (other) {
			const kept = {
				accountName: this.accountName,
				amount: fields.amount,
				balanceChange: transferBalanceChange(filledFrom, fields, fields.accountId)
			};
			const movesTo = this.#accounts.all.find((a) => a._id === fields.transferAccountId)?.name;
			this.#askToReplace(edit, {
				kind: 'replaceTransfer',
				changes: replacementChanges(kept, other, movesTo)
			});
			return undefined;
		}
		if (edit.expectedSplit && !fields.splits) {
			this.#askToReplace(edit, {
				kind: 'removeSplit',
				lineCount: edit.expectedSplit.lines.length
			});
			return undefined;
		}
		return this.#saveFields(then, edit);
	}

	#askToReplace(edit: Edit, confirmation: Confirmation) {
		this.#replacing = { edit, candidates: this.#candidates };
		this.ask(confirmation);
	}

	#replace() {
		const replacing = this.#replacing;
		this.keep();
		return replacing ? this.#saveFields('close', replacing.edit) : Promise.resolve(undefined);
	}

	async #saveFields(then: Then, fields: Fields | Edit): Promise<FocusTarget | undefined> {
		const kept = { accountId: this.fields.accountId, date: this.fields.date };
		const editing = 'transactionId' in fields;
		const saved =
			this.transaction?.approved === false ? 'Transaction saved and approved' : 'Transaction saved';
		let next: FocusTarget | undefined;
		const refused = await this.#write({
			work: async () => {
				await ('transactionId' in fields ? this.#update(fields) : this.#create(fields));
			},
			operation: 'Save',
			done: editing ? saved : 'Transaction added',
			...(then === 'addAnother' && {
				succeeded: () => {
					this.#start(kept);
					next = { kind: 'payee' };
				}
			})
		});
		return refused ?? next;
	}

	async #write<A>({
		work,
		operation,
		done,
		succeeded = () => {
			this.#close();
		}
	}: {
		readonly work: () => PromiseLike<A>;
		readonly operation: string;
		readonly done: string;
		readonly succeeded?: (value: A) => void;
	}): Promise<Field | undefined> {
		this.#actedOn = this.transaction;
		const result = await this.#session.run('write', work);
		this.keep();
		if (result.ok) {
			this.#problem = NO_PROBLEM;
			succeeded(result.value);
			this.#ondone(done);
			return undefined;
		}
		const field = result.error?.field === 'date' ? { kind: 'date' as const } : undefined;
		this.#problem = { message: errorLabel(result.error, operation), field };
		return field;
	}

	async #approveSaved() {
		if (!this.transaction || this.saving) return undefined;
		const transactionId = this.transaction._id;
		return this.#write({
			work: () => this.#approve({ transactionId }),
			operation: 'Approve',
			done: 'Transaction approved'
		});
	}

	async unmatch(importId: Id<'imports'>) {
		if (this.locked || this.saving) return undefined;
		return this.#write({
			work: () => this.#unmatch({ importId }),
			operation: 'Unmatch',
			done: 'Bank Row unmatched'
		});
	}

	resolveBankRow(importId: Id<'imports'>, keep: 'bank' | 'mine') {
		return this.#write({
			work: () => this.#resolveBankChange({ importId, keep }),
			operation: 'Bank change',
			done: keep === 'bank' ? 'Transaction → Bank version' : 'Transaction → Unchanged'
		});
	}

	async #unlockSaved() {
		const saved = this.#draft.filledFrom;
		if (!saved || this.saving) return undefined;
		return this.#write({
			work: () => this.#unlock(transactionUnlock(saved)),
			operation: 'Unlock',
			done: 'Transaction unlocked',
			succeeded: (result) => {
				const { filledFrom } = this.#draft;
				if (result && filledFrom?.transfer) {
					const transfer = { ...filledFrom.transfer, pairRevision: result.pairRevision };
					this.#rebase(true, { ...this.#draft, filledFrom: { ...filledFrom, transfer } });
				}
				this.#unlocked = true;
			}
		});
	}

	async #delete() {
		if (!this.transaction) return undefined;
		const transactionId = this.transaction._id;
		return this.#write({
			work: () => this.#remove({ transactionId }),
			operation: 'Delete',
			done: 'Transaction deleted',
			succeeded: () => {
				this.#ondeleted(transactionId);
				this.#close();
			}
		});
	}
}
