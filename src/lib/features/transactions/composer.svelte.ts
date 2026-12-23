import { useMutation } from 'convex-svelte';
import { createContext, type Component } from 'svelte';
import type { Attachment } from 'svelte/attachments';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { attempt } from '$lib/shared/attempt';
import { mainRegion, type FocusReturn } from '$lib/shared/focusReturn';

import {
	resolveOutgoing,
	type CreateFingerprint,
	type OperationId,
	type OutgoingEntry,
	type RowPatch
} from './domain/rowOperations';
import { menuTrigger, editButtonOf } from './registerFocus.svelte';
import type { Row } from './registerRows.svelte';
import { refusalOf, type Creation, type KeptDraft, type Revision } from './submission';
import type { EditorHost, TransactionEditor } from './transactionEditor.svelte';

type TransactionId = Id<'transactions'>;
export type Outgoing = OutgoingEntry<TransactionId, Creation>;

export type EditOutcome =
	| { readonly kind: 'confirmed'; readonly message: string }
	| { readonly kind: 'refused' };

export interface ComposerHost {
	readonly accountId: Id<'accounts'> | undefined;
	readonly savedIds: ReadonlySet<TransactionId>;
	readonly returnFocus: FocusReturn;
	readonly live: (transactionId: TransactionId) => Row | undefined;
	readonly setCleared: (row: Row, checked: boolean) => void;
	readonly onOptimisticEdit: (row: Row, patch: RowPatch) => OperationId;
	readonly onSettleEdit: (id: OperationId, outcome: EditOutcome) => void;
	readonly onadded: (created: CreateFingerprint) => void;
	readonly ondone: (message: string, row: Row | undefined) => void;
	readonly ondeleted: (transactionId: TransactionId) => void;
}

type Opened = { readonly kind: 'add' | 'edit' } | { readonly kind: 'review'; readonly row: Row };

const RECEIPT_MS = 3000;
const PRELOAD_MS = 1000;

function whenIdle(work: () => void) {
	if ('requestIdleCallback' in window) {
		const scheduled = requestIdleCallback(work);
		return () => {
			cancelIdleCallback(scheduled);
		};
	}
	const scheduled = setTimeout(work, PRELOAD_MS);
	return () => {
		clearTimeout(scheduled);
	};
}

export class Composer {
	readonly #sendCreate = useMutation(api.transactions.functions.create);
	readonly #sendUpdate = useMutation(api.transactions.functions.update);
	#host = $state.raw<ComposerHost | undefined>();
	#from = $state.raw<ComposerHost | undefined>();
	#opened: Opened = { kind: 'add' };
	#outgoing = $state.raw<readonly Outgoing[]>([]);
	#refused = $state.raw<readonly KeptDraft[]>([]);
	#created: ReadonlySet<TransactionId> = new Set();
	#nextTempId = 0;
	#receipt = $state('');
	#receiptTimeout: ReturnType<typeof setTimeout> | undefined;
	#Sheet = $state.raw<Component | undefined>();
	#unavailable = $state(false);
	#editor = $state.raw<TransactionEditor | undefined>();
	#waitingToOpen = $state.raw<((editor: TransactionEditor) => void) | undefined>();
	#docked = $state(false);

	readonly outgoing = $derived.by(() => this.#outgoing);
	readonly refused = $derived.by(() => this.#refused[0]);
	readonly receipt = $derived.by(() => this.#receipt);
	readonly unavailable = $derived.by(() => this.#unavailable);
	readonly showsBar = $derived.by(() => this.#unavailable || this.#refused.length > 0);
	readonly Sheet = $derived.by(() => this.#Sheet);
	readonly editing = $derived.by(
		() => this.#editor?.isOpen === true || this.#waitingToOpen !== undefined
	);
	readonly docked = $derived.by(() => this.#docked);
	readonly #here = $derived.by(() => (this.#from === this.#host ? this.#host : undefined));

	readonly returnFocus: FocusReturn = {
		opener: (opened) => {
			switch (this.#opened.kind) {
				case 'add':
					return menuTrigger();
				case 'review':
					return editButtonOf(this.#opened.row);
				case 'edit':
					return this.#here?.returnFocus.opener?.(opened);
			}
		},
		continuation: () =>
			this.#opened.kind === 'edit' ? this.#here?.returnFocus.continuation?.() : undefined,
		fallback: mainRegion
	};

	readonly editorHost: EditorHost = {
		live: (transactionId) => this.#here?.live(transactionId),
		defaultAccountId: () => this.#here?.accountId,
		setCleared: (row, checked) => this.#here?.setCleared(row, checked),
		oncreate: (creation) => void this.#create(creation),
		onrevise: (revision) => void this.#revise(revision),
		onrefused: (kept) => {
			this.#keep(kept);
		},
		ondone: (message, row) => {
			if (this.#here) this.#here.ondone(message, row);
			else this.#show(message);
		},
		ondeleted: (transactionId) => this.#here?.ondeleted(transactionId)
	};

	mount(): () => void {
		const stopPreload = whenIdle(() => void this.#load());
		return () => {
			stopPreload();
			clearTimeout(this.#receiptTimeout);
		};
	}

	attach(host: ComposerHost): () => void {
		this.#host = host;
		return () => {
			if (this.#host === host) this.#host = undefined;
		};
	}

	readonly dock: Attachment<HTMLElement> = () => {
		this.#docked = true;
		return () => {
			this.#docked = false;
		};
	};

	present(editor: TransactionEditor): () => void {
		this.#editor = editor;
		this.#waitingToOpen?.(editor);
		this.#waitingToOpen = undefined;
		return () => {
			this.#editor = undefined;
		};
	}

	add() {
		this.#open({ kind: 'add' }, (editor) => {
			editor.open(undefined);
		});
	}

	edit(row: Row, option?: string) {
		this.#open({ kind: 'edit' }, (editor) => {
			editor.open(row, option);
		});
	}

	review() {
		const kept = this.refused;
		if (kept === undefined) return;
		const { row } = kept;
		this.#open(row === undefined ? { kind: 'add' } : { kind: 'review', row }, (editor) => {
			this.#refused = this.#refused.filter((other) => other !== kept);
			editor.resume(kept);
		});
	}

	leavePage() {
		this.#editor?.leave();
	}

	#open(opened: Opened, open: (editor: TransactionEditor) => void) {
		if (this.#editor?.isOpen) return;
		const begin = (editor: TransactionEditor) => {
			this.#opened = opened;
			this.#from = this.#host;
			open(editor);
		};
		if (this.#editor) {
			begin(this.#editor);
			return;
		}
		this.#waitingToOpen = begin;
		void this.#load();
	}

	async #load() {
		if (this.#Sheet !== undefined) return;
		const loaded = await attempt(() => import('./composer-sheet.svelte'));
		if (loaded.ok) {
			this.#Sheet = loaded.value.default;
			this.#unavailable = false;
			return;
		}
		if (this.#waitingToOpen !== undefined) this.#unavailable = true;
		this.#waitingToOpen = undefined;
	}

	async #create(creation: Creation) {
		const { draft, fields, shown } = creation;
		const tempId = `outgoing-${String(this.#nextTempId++)}`;
		const fingerprint: CreateFingerprint = {
			accountId: shown.accountId,
			date: shown.date,
			amountCents: shown.amount,
			payeeName: shown.payeeName,
			categoryId: shown.categoryId
		};
		this.#outgoing = [
			...this.#outgoing,
			{
				tempId,
				fingerprint,
				knownServerIds: new Set([...(this.#host?.savedIds ?? []), ...this.#created]),
				serverId: undefined,
				status: 'saving',
				draft: creation
			}
		];
		const created = await attempt(() => this.#sendCreate(fields));
		if (!created.ok) {
			this.#outgoing = this.#outgoing.filter((entry) => entry.tempId !== tempId);
			this.#keep({ row: undefined, draft, problem: refusalOf(created.error, 'Save') });
			return;
		}
		this.#created = new Set([...this.#created, created.value]);
		this.#outgoing = resolveOutgoing(this.#outgoing, tempId, created.value);
		if (this.#host) this.#host.onadded(fingerprint);
		else this.#show('Transaction added');
	}

	async #revise({ row, draft, fields, shown }: Revision) {
		const from = this.#host;
		const id = from?.onOptimisticEdit(row, shown);
		const saved = await attempt(() => this.#sendUpdate(fields));
		const message = row.approved ? 'Transaction saved' : 'Transaction saved and approved';
		if (id !== undefined)
			from?.onSettleEdit(id, saved.ok ? { kind: 'confirmed', message } : { kind: 'refused' });
		if (!saved.ok) this.#keep({ row, draft, problem: refusalOf(saved.error, 'Save') });
		else if (from === undefined || from !== this.#host) this.#show(message);
	}

	#keep(kept: KeptDraft) {
		this.#refused = [...this.#refused, kept];
	}

	#show(message: string) {
		this.#receipt = message;
		clearTimeout(this.#receiptTimeout);
		this.#receiptTimeout = setTimeout(() => (this.#receipt = ''), RECEIPT_MS);
	}
}

export const [getComposer, setComposer] = createContext<Composer>();
