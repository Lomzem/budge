import type { FunctionArgs } from 'convex/server';
import { closeConvex } from 'convex-svelte';
import { vi } from 'vitest';

import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { startBudget } from '../../../convex/test.helper';
import type { ModelState } from '../../budget-queue/replay/trace';
import { ScriptedSocket } from '../../budget-queue/replay/session';
import { page as address } from './doors/app-state';
import { openHeadless } from './headless-page';
import type { Row } from './open-page';
import { ScriptedServer, settle } from './scripted-server';

export const TODAY = '2026-10-15';
const NEVER_REACHED = '2026-01-01';
const CARD_SETTLE_MS = 250;
const AMOUNT = -1000;

export const BANK_ROWS = ['r1', 'r2', 'r3'] as const;
const DATES = { r1: '2026-10-14', r2: '2026-10-13', r3: '2026-10-12' } as const;
export const PAYEES: Readonly<Record<string, string>> = {
	r1: 'Pantry',
	r2: 'Quarry',
	r3: 'Pantry'
};
const FILTERS = {
	all: { status: '', from: '' },
	waiting: { status: 'unapproved', from: NEVER_REACHED },
	dated: { status: '', from: NEVER_REACHED }
} as const;
type View = keyof typeof FILTERS;

export interface Did {
	readonly do: string;
	readonly row: string;
	readonly option: string;
	readonly count: number;
}

export interface Setting {
	readonly rows: readonly string[];
	readonly categorized: ReadonlySet<string>;
	readonly approved: ReadonlySet<string>;
	readonly view: View;
}

type Backend = Awaited<ReturnType<typeof seed>>;

async function seed({ rows, categorized, approved }: Setting) {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 0], Vault: ['cash', 0], Wallet: ['cash', 0] },
		groups: { Everyday: ['Groceries', 'Rent'] }
	});
	const { Checking, Wallet } = backend.accounts;
	await backend.t.run(async (ctx) => {
		for (const opening of await ctx.db.query('transactions').collect())
			await ctx.db.delete('transactions', opening._id);
	});
	const { Groceries: A, Rent: B } = backend.categories;
	const save = async (fields: FunctionArgs<typeof api.transactions.functions.create>) => {
		const transactionId = await backend.owner.mutation(api.transactions.functions.create, fields);
		const { accountId, date, amount } = fields;
		await backend.t.run((ctx) =>
			ctx.db.insert('imports', {
				source: 'csv',
				accountId,
				date,
				amount,
				bankText: 'BANK',
				transactionId,
				matched: false,
				state: 'linked'
			})
		);
		return transactionId;
	};
	const other = { accountId: Wallet, date: DATES.r2, amount: -AMOUNT, memo: '' };
	await save({ ...other, payee: 'Other side', categoryId: B });
	const ids: Partial<Record<string, Id<'transactions'>>> = {};
	for (const name of BANK_ROWS.filter((row) => rows.includes(row))) {
		ids[name] = await save({
			accountId: Checking,
			date: DATES[name],
			amount: AMOUNT,
			payee: PAYEES[name] ?? '',
			memo: '',
			...(categorized.has(name) ? { categoryId: A } : {})
		});
	}
	const transactionIds = BANK_ROWS.flatMap((name) => {
		const id = ids[name];
		return id === undefined || approved.has(name) ? [] : [id];
	});
	if (transactionIds.length > 0)
		await backend.owner.mutation(api.transactions.functions.unapprove, { transactionIds });
	return { ...backend, ids, options: { A, B } };
}

function stubPage(view: View) {
	const { status, from } = FILTERS[view];
	const url = new URL('https://budge.test/transactions');
	if (status !== '') url.searchParams.set('status', status);
	if (from !== '') url.searchParams.set('from', from);
	address.url = url;
	vi.stubGlobal('location', { href: url.href });
	vi.stubGlobal('window', new EventTarget());
	vi.stubGlobal(
		'document',
		Object.assign(new EventTarget(), {
			body: {},
			activeElement: null,
			getElementById: () => null,
			querySelector: () => null,
			querySelectorAll: () => []
		})
	);
}

function createdIn(value: unknown, ids: Backend['ids']) {
	if (typeof value !== 'string') return;
	ids[ids.n1 === undefined ? 'n1' : 'n2'] = value as Id<'transactions'>;
}

export async function startSession(setting: Setting) {
	const backend = await seed(setting);
	const { accounts, ids, options } = backend;
	stubPage(setting.view);
	const { page, close } = openHeadless(
		accounts.Checking,
		ScriptedSocket as unknown as typeof WebSocket
	);
	const { register, composer, editor, saveNow, leave } = page;
	const { triage } = register;
	const server = new ScriptedServer(backend.owner);
	await settle();
	let { view } = setting;
	await server.transition(1, view === 'all');
	let drafts = 0;

	const optionOf = (name: string) => {
		if (name === 'A' || name === 'B') return options[name];
		if (name === 'none') return '';
		return `transfer:${name === 'T0' ? accounts.Vault : accounts.Wallet}`;
	};
	const listed = () =>
		register.sections.flatMap((section) =>
			register.filters.byPayee ? section.payees.flatMap((group) => group.rows) : section.rows
		);
	const rowOf = (name: string) => {
		const row = listed().find(({ _id }) => _id === ids[name]);
		if (row === undefined) throw new Error(`${name} is not on the page.`);
		return row;
	};
	const draftFor = (saved: Row | undefined) => ({
		...page.draftFor(saved, TODAY),
		memo: String(++drafts)
	});
	const shownWith = (categoryId: Id<'categories'>, amount: number, payeeName: string | null) => ({
		accountId: accounts.Checking,
		accountName: 'Checking',
		amount,
		payeeName,
		memo: null,
		categoryId,
		categoryName: 'Category',
		approved: true
	});

	const create = (draft = draftFor(undefined)) => {
		const { Checking: accountId } = accounts;
		composer.editorHost.oncreate({
			draft,
			fields: {
				accountId,
				date: TODAY,
				amount: -500,
				payee: 'Cafe',
				memo: '',
				categoryId: options.A
			},
			shown: { ...shownWith(options.A, -500, 'Cafe'), date: TODAY }
		});
	};
	const fieldsOf = (row: Row) => ({
		transactionId: row._id,
		accountId: row.accountId,
		date: row.date,
		amount: row.amount,
		payee: row.payeeName ?? '',
		memo: ''
	});
	const revise = (row: Row, draft = draftFor(row)) => {
		composer.editorHost.onrevise({
			row,
			draft,
			fields: { ...fieldsOf(row), categoryId: options.B },
			shown: { ...shownWith(options.B, row.amount, row.payeeName), date: row.date }
		});
	};
	const saveHandOff = (row: Row) => {
		const splits = [
			{ categoryId: options.A, amount: row.amount / 2, memo: '' },
			{ categoryId: options.B, amount: row.amount / 2, memo: '' }
		];
		saveNow({ ...fieldsOf(row), splits }).then(
			() => {
				composer.editorHost.ondone('Transaction saved', row);
				editor.close();
			},
			() => undefined
		);
	};
	const saveEditor = () => {
		const { row, kept } = editor;
		if (kept === undefined) {
			if (row !== undefined) saveHandOff(row);
			return;
		}
		editor.close();
		if (row === undefined) create(kept.draft);
		else revise(row, kept.draft);
	};

	const onPage: Readonly<Record<string, (did: Did) => void>> = {
		approve: ({ row }) => void register.approve(rowOf(row)),
		pick: ({ row, option }) => {
			register.pickCategory(rowOf(row), optionOf(option), false);
		},
		approveEvery: () => void register.approveEvery(),
		categorizeSelected: ({ option }) => void register.categorizeSelected(optionOf(option), true),
		undo: () => void register.undo(),
		select: () => void register.startSelecting(),
		tick: ({ row }) => {
			const { _id } = rowOf(row);
			register.select([_id], !register.isSelected(_id));
		},
		done: () => void register.stopSelecting(),
		filter: ({ option }) => {
			view = option as View;
			register.filters.change(FILTERS[view]);
		},
		group: () => {
			register.filters.byPayee = !register.filters.byPayee;
		},
		leavePage: leave,
		create: () => {
			composer.add();
			editor.close();
			create();
		},
		edit: ({ row }) => {
			const edited = rowOf(row);
			register.edit(edited);
			editor.close();
			revise(edited);
		},
		review: () => {
			composer.review();
		},
		saveEditor,
		cancelEditor: () => {
			editor.close();
		},
		openTriage: () => {
			triage.open(null);
		},
		triagePick: ({ option }) => {
			triage.remember = false;
			triage.pick(optionOf(option));
		},
		triageSkip: () => {
			triage.skip();
		},
		triageBack: () => {
			triage.back();
		},
		triageSplit: () => {
			triage.split();
		},
		closeTriage: () => {
			triage.close();
		}
	};
	const onServer: Readonly<Record<string, (did: Did) => Promise<void>>> = {
		commit: async () => {
			createdIn(await server.commit(false), ids);
		},
		commitLate: async () => {
			createdIn(await server.commit(true), ids);
		},
		hear: () => server.hear(),
		refuse: () => server.refuse(),
		reject: () => server.reject(),
		transition: ({ count }) => server.transition(count, view === 'all')
	};

	const tapTooSoon = async (cardBefore: Id<'transactions'> | undefined) => {
		const card = triage.showing ? triage.card?.row._id : undefined;
		if (card !== undefined && card !== cardBefore) {
			triage.skip();
			triage.pick(options.A);
			await settle();
		}
		await vi.advanceTimersByTimeAsync(CARD_SETTLE_MS);
	};

	const run = async (did: Did) => {
		const cardBefore = triage.card?.row._id;
		const answer = onServer[did.do];
		if (answer === undefined) {
			const act = onPage[did.do];
			if (act === undefined) throw new Error(`The replay has no step ${did.do}.`);
			act(did);
			await settle();
		} else await answer(did);
		await tapTooSoon(cardBefore);
	};

	const nameOf = (id: string | undefined) =>
		Object.keys(ids).find((name) => ids[name] === id) ?? id ?? '';
	const categoryOf = (row: Pick<Row, 'splits' | 'transfer' | 'categoryId'>) => {
		if (row.transfer) return 'T';
		if (row.splits) return 'S';
		if (row.categoryId === null) return 'none';
		return row.categoryId === options.A ? 'A' : 'B';
	};
	const savedRow = async (name: string) => {
		const id = ids[name];
		if (id === undefined) return undefined;
		const saved = await backend.t.run((ctx) => ctx.db.get('transactions', id));
		if (saved === null) return undefined;
		return {
			cat: categoryOf({
				transfer: saved.transferTransactionId === undefined ? null : ({} as Row['transfer']),
				splits: saved.split === true ? [] : null,
				categoryId: saved.categoryId ?? null
			}),
			approved: saved.approved !== false
		};
	};

	const undoShown = () => {
		const { undoable } = register;
		if (undoable === null) return undefined;
		const touched =
			undoable.kind === 'categorized'
				? undoable.record.changes.map((change) => change.transactionId)
				: [];
		const undone = undoable.kind === 'approved' ? undoable.transactionIds : touched;
		return { kind: undoable.kind, ids: undone.map(nameOf).toSorted() };
	};
	const sheetShown = () => {
		if (!triage.showing) return undefined;
		const { card } = triage;
		return {
			card: nameOf(card?.row._id),
			cat: card === undefined ? '' : categoryOf(card.row),
			left: Number.parseInt(triage.left, 10),
			lookingUp: triage.lookingUp,
			back: triage.canGoBack,
			alert: triage.alert
		};
	};
	const pageShown = () => ({
		loaded: !register.bulkBlocked,
		rows: listed().map((row) => ({
			id: nameOf(row._id),
			cat: categoryOf(row),
			approved: row.approved,
			busy: register.isBusy(row)
		})),
		outgoing: register.sections.flatMap(({ placed }) =>
			placed.filter((item) => item.kind === 'outgoing')
		).length,
		undoBlocked: register.undoBlocked,
		selected: register.selected.map((row) => nameOf(row._id)).toSorted(),
		selecting: register.selectMode,
		sheet: sheetShown()
	});

	const observe = async (here: boolean) => ({
		page: here ? pageShown() : undefined,
		problem: register.problem,
		undo: here ? undoShown() : undefined,
		editor: editor.isOpen,
		kept: composer.refused?.draft.memo,
		saved: await Promise.all([...setting.rows, 'n1', 'n2'].map(savedRow)),
		unanswered: server.waitingMutations,
		asked: here ? server.asked() : undefined
	});

	return {
		run,
		observe,
		end: () => {
			leave();
			close();
			void closeConvex();
			vi.unstubAllGlobals();
		}
	};
}

export function settingOf(start: ModelState, view: string): Setting {
	const rows = BANK_ROWS.filter((name) => start.at('server', name) !== undefined);
	return {
		rows,
		categorized: new Set(rows.filter((name) => start.at('server', name, 'cat') === 'A')),
		approved: new Set(rows.filter((name) => start.at('server', name, 'approved') === true)),
		view: view as View
	};
}
