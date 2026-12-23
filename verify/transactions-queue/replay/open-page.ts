import type { FunctionArgs, FunctionReturnType } from 'convex/server';

import type { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';

type Functions = typeof api.transactions.functions;
export type Row = FunctionReturnType<Functions['list']>['page'][number];

export interface Draft {
	readonly memo: string;
}

export interface KeptDraft {
	readonly row: Row | undefined;
	readonly draft: Draft;
}

type Undoable =
	| {
			readonly kind: 'categorized';
			readonly record: {
				readonly changes: readonly { readonly transactionId: Id<'transactions'> }[];
			};
	  }
	| { readonly kind: 'approved'; readonly transactionIds: readonly Id<'transactions'>[] }
	| { readonly kind: 'undone' };

interface Section {
	readonly rows: readonly Row[];
	readonly payees: readonly { readonly rows: readonly Row[] }[];
	readonly placed: readonly { readonly kind: 'saved' | 'outgoing' }[];
}

interface OpenSheet {
	readonly showing: boolean;
	readonly card: { readonly row: Row } | undefined;
	readonly left: string;
	readonly lookingUp: boolean;
	readonly canGoBack: boolean;
	readonly alert: string;
	remember: boolean;
	open(opener: null): void;
	pick(option: string): void;
	skip(): void;
	back(): void;
	split(): void;
	close(): void;
}

export interface OpenRegister {
	readonly sections: readonly Section[];
	readonly selected: readonly Row[];
	readonly selectMode: boolean;
	readonly bulkBlocked: boolean;
	readonly approveAllBlocked: boolean;
	readonly undoBlocked: boolean;
	readonly undoable: Undoable | null;
	readonly problem: string;
	readonly triage: OpenSheet;
	readonly filters: {
		byPayee: boolean;
		change(filters: { readonly status: string; readonly from: string }): void;
	};
	isBusy(row: Row): boolean;
	isSelected(id: Id<'transactions'>): boolean;
	approve(row: Row): Promise<void>;
	pickCategory(row: Row, option: string, remember: boolean): void;
	approveEvery(): Promise<void>;
	categorizeSelected(option: string, approve: boolean): Promise<void>;
	undo(): Promise<void>;
	startSelecting(): unknown;
	select(ids: readonly Id<'transactions'>[], picked: boolean): void;
	stopSelecting(): unknown;
	edit(row: Row): void;
}

interface Submitted<Fields> {
	readonly draft: Draft;
	readonly fields: Fields;
	readonly shown: object;
}

export interface OpenComposer {
	readonly outgoing: readonly unknown[];
	readonly refused: KeptDraft | undefined;
	readonly editorHost: {
		oncreate(created: Submitted<FunctionArgs<Functions['create']>>): void;
		onrevise(revised: Submitted<FunctionArgs<Functions['update']>> & { readonly row: Row }): void;
		ondone(message: string, row: Row): void;
	};
	add(): void;
	review(): void;
}

export interface OpenPage {
	readonly register: OpenRegister;
	readonly leave: () => void;
	readonly composer: OpenComposer;
	readonly editor: {
		readonly isOpen: boolean;
		row: Row | undefined;
		kept: KeptDraft | undefined;
		close(): void;
	};
	readonly saveNow: (fields: FunctionArgs<Functions['update']>) => Promise<null>;
	readonly draftFor: (saved: Row | undefined, today: string) => Draft;
}
