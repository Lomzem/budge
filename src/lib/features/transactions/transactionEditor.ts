import type { FunctionArgs, FunctionReturnType } from 'convex/server';

import type { api } from '$convex/_generated/api';
import type { Doc, Id } from '$convex/_generated/dataModel';

import { isIsoDate } from '$lib/shared/domain/date';
import { formatCents, parseCents } from '$lib/shared/domain/money';
import { SPLIT_LINE_LIMIT } from './domain/limits';

export type Fields = FunctionArgs<typeof api.transactions.functions.create>;

type TransferCandidate = Pick<
	FunctionReturnType<typeof api.transactions.functions.transferCandidates>[number],
	'_id' | 'revision'
>;

type Row = FunctionReturnType<typeof api.transactions.functions.list>['page'][number];

type TransferRow = Pick<Row, 'accountId' | 'amount' | 'date' | 'memo' | 'transfer'>;
type TransferEdit = Pick<
	Fields,
	'accountId' | 'amount' | 'transferAccountId' | 'transferTransactionId'
>;

function linksAnotherEntry(row: TransferRow | undefined, edit: TransferEdit) {
	return (
		edit.transferTransactionId !== undefined &&
		edit.transferTransactionId !== row?.transfer?.transactionId
	);
}

export function transferBalanceChange(
	row: TransferRow | undefined,
	edit: TransferEdit,
	accountId: Id<'accounts'>
) {
	let change = 0;
	if (row?.accountId === accountId) change -= row.amount;
	if (row?.transfer?.accountId === accountId) change += row.amount;
	if (edit.accountId === accountId) change += edit.amount;
	if (edit.transferAccountId === accountId && !linksAnotherEntry(row, edit)) change -= edit.amount;
	return change;
}

function transferSnapshot(row: TransferRow, other: NonNullable<Row['transfer']>) {
	return {
		pairRevision: other.pairRevision,
		transactionId: other.transactionId,
		accountId: other.accountId,
		amount: -row.amount,
		editedAccountId: row.accountId,
		date: row.date,
		memo: row.memo ?? ''
	};
}

export function transferToReplace(row: TransferRow, edit: TransferEdit) {
	if (!row.transfer) return undefined;
	const { accountId, accountName } = row.transfer;
	const linking = linksAnotherEntry(row, edit);
	if (edit.transferAccountId === accountId && !linking) return undefined;
	return {
		expected: transferSnapshot(row, row.transfer),
		accountName,
		action: edit.transferAccountId === undefined || linking ? 'deletes' : 'moves',
		balanceChange: transferBalanceChange(row, edit, accountId)
	};
}

export type Direction = 'outflow' | 'inflow';

export interface Line {
	readonly key: number;
	categoryId: string;
	amount: string;
	memo: string;
}

export type Choice =
	| { readonly kind: 'uncategorized' }
	| { readonly kind: 'category'; readonly categoryId: Id<'categories'> }
	| { readonly kind: 'transfer'; readonly accountId: Id<'accounts'> }
	| { readonly kind: 'split' };

export type Selection =
	| Choice
	| { readonly kind: 'recalling' }
	| { readonly kind: 'recallFailed'; readonly message: string };

export interface Draft {
	accountId: string;
	date: string;
	payee: string;
	direction: Direction;
	amount: string;
	memo: string;
	readonly lines: Line[];
	readonly choice: Choice;
	readonly picked: boolean;
	remember: boolean;
	readonly link:
		| { readonly value: string; readonly date: string; readonly amount: number | undefined }
		| undefined;
	readonly nextLineKey: number;
	readonly filledFrom: Original | null;
}

interface Original extends TransferRow {
	readonly _id: Id<'transactions'>;
	readonly splits: Fields['splits'];
	payeeName: string | null;
}

interface SavedSize {
	readonly date: string;
	readonly amount: number;
}

export interface Saved extends SavedSize {
	readonly _id: Id<'transactions'>;
	readonly accountId: Id<'accounts'>;
	readonly payeeName: string | null;
	readonly startingBalance: boolean;
	readonly memo: string | null;
	readonly categoryId: Id<'categories'> | null;
	readonly categoryName: string | null;
	readonly splits:
		| readonly {
				readonly categoryId: Id<'categories'>;
				readonly categoryName: string;
				readonly amount: number;
				readonly memo: string | null;
		  }[]
		| null;
	readonly transfer: Row['transfer'];
	readonly bankRows: readonly unknown[];
}

export interface AccountChoice {
	readonly _id: Id<'accounts'>;
	readonly name: string;
	readonly kind: Doc<'accounts'>['kind'];
}

export interface Catalog {
	readonly readyToAssignId: Id<'categories'> | null;
	readonly groups: readonly {
		readonly categories: readonly { readonly _id: Id<'categories'> }[];
	}[];
}

export type Lookup<A> =
	| { readonly kind: 'loading' }
	| { readonly kind: 'failed'; readonly stale: boolean }
	| { readonly kind: 'loaded'; readonly data: A; readonly stale: boolean };

export interface World {
	readonly saved: Saved | undefined;
	readonly accounts: readonly AccountChoice[];
	readonly categories: Lookup<Catalog>;
	readonly payeeMemory: Lookup<Id<'categories'> | null>;
}

export type Field =
	| { readonly kind: 'account' | 'date' | 'amount' | 'category' }
	| { readonly kind: 'lineCategory' | 'lineAmount'; readonly key: number };

export type Payload =
	| { readonly kind: 'waiting' }
	| { readonly kind: 'invalid'; readonly message: string; readonly field: Field }
	| { readonly kind: 'ready'; readonly fields: Fields };

export interface Remembering {
	readonly payee: string;
	readonly remembered: Id<'categories'> | null | undefined;
	readonly already: boolean;
}

export interface View<Candidate> {
	readonly selection: Selection;
	readonly remembering: Remembering | undefined;
	readonly transferAccounts: readonly AccountChoice[];
	readonly remainder: number | undefined;
	readonly transfer:
		| { readonly kind: 'none' | 'loading' | 'failed' }
		| { readonly kind: 'loaded'; readonly candidates: readonly Candidate[]; readonly link: string };
	readonly payload: Payload;
}

export const NEW_SIDE = 'new';

const UNCATEGORIZED_OPTION = '';
const SPLIT_OPTION = 'split';
const TRANSFER_OPTION = 'transfer:';
const UNRESOLVED_OPTION = 'unresolved';

export function lookupOf<A>(query: {
	readonly data: A | undefined;
	readonly error: Error | undefined;
	readonly isStale: boolean;
}): Lookup<A> {
	if (query.error !== undefined) return { kind: 'failed', stale: query.isStale };
	if (query.data === undefined) return { kind: 'loading' };
	return { kind: 'loaded', data: query.data, stale: query.isStale };
}

function shownSize(cents: number) {
	return formatCents(Math.abs(cents)).replace('$', '');
}

function directionOf(cents: number): Direction {
	return cents < 0 ? 'outflow' : 'inflow';
}

function choiceOf(saved: Pick<Saved, 'transfer' | 'splits' | 'categoryId'>): Choice {
	if (saved.transfer) return { kind: 'transfer', accountId: saved.transfer.accountId };
	if (saved.splits) return { kind: 'split' };
	if (saved.categoryId !== null) return { kind: 'category', categoryId: saved.categoryId };
	return { kind: 'uncategorized' };
}

export function openDraft(start: {
	readonly saved: Saved | undefined;
	readonly defaultAccountId: Id<'accounts'> | undefined;
	readonly accounts: readonly AccountChoice[];
	readonly today: string;
}): Draft {
	const { saved } = start;
	if (saved === undefined) {
		return {
			accountId: start.defaultAccountId ?? start.accounts[0]?._id ?? '',
			date: start.today,
			payee: '',
			direction: 'outflow',
			amount: '',
			memo: '',
			lines: [],
			choice: { kind: 'uncategorized' },
			picked: false,
			remember: true,
			link: undefined,
			nextLineKey: 0,
			filledFrom: null
		};
	}
	const sign = saved.amount < 0 ? -1 : 1;
	const originalSplits = saved.splits?.map(({ categoryId, amount, memo }) => ({
		categoryId,
		amount,
		memo: memo ?? ''
	}));
	const lines = (originalSplits ?? []).map((line, key) => ({
		key,
		categoryId: line.categoryId,
		amount: formatCents(sign * line.amount).replace('$', ''),
		memo: line.memo
	}));
	return {
		accountId: saved.accountId,
		date: saved.date,
		payee: saved.payeeName ?? '',
		direction: directionOf(saved.amount),
		amount: shownSize(saved.amount),
		memo: saved.memo ?? '',
		lines,
		choice: choiceOf(saved),
		picked: false,
		remember: true,
		link: undefined,
		nextLineKey: lines.length,
		filledFrom: {
			_id: saved._id,
			splits: originalSplits,
			accountId: saved.accountId,
			date: saved.date,
			amount: saved.amount,
			memo: saved.memo,
			payeeName: saved.payeeName,
			transfer: saved.transfer
		}
	};
}

export function followSaved(draft: Draft, live: SavedSize): Draft {
	const before = draft.filledFrom;
	if (before === null) return draft;
	const dateUntouched = draft.date === before.date;
	const amountUntouched =
		draft.amount === shownSize(before.amount) && draft.direction === directionOf(before.amount);
	return {
		...draft,
		filledFrom: {
			...before,
			date: dateUntouched ? live.date : before.date,
			amount: amountUntouched ? live.amount : before.amount
		},
		...(dateUntouched ? { date: live.date } : {}),
		...(amountUntouched
			? { amount: shownSize(live.amount), direction: directionOf(live.amount) }
			: {})
	};
}

export function transactionUnlock(
	saved: Original
): FunctionArgs<typeof api.transactions.functions.unlock> {
	return {
		transactionId: saved._id,
		...(saved.transfer && { expectedTransfer: transferSnapshot(saved, saved.transfer) })
	};
}

export function transactionEdit(saved: Original, fields: Fields) {
	const other = transferToReplace(saved, fields);
	const transfer = other?.expected ?? (saved.transfer && transferSnapshot(saved, saved.transfer));
	const edit: FunctionArgs<typeof api.transactions.functions.update> = {
		transactionId: saved._id,
		...fields,
		...(transfer && { expectedTransfer: { ...transfer, intent: other ? 'replace' : 'keep' } }),
		...(saved.splits && {
			expectedSplit: {
				accountId: saved.accountId,
				date: saved.date,
				memo: saved.memo ?? '',
				payee: saved.payeeName ?? '',
				lines: saved.splits
			}
		})
	};
	return { edit, other };
}

function recallsCategory(draft: Draft) {
	return !draft.picked && draft.choice.kind === 'uncategorized';
}

export function recallQuery(draft: Draft): { name: string } | undefined {
	return recallsCategory(draft) ? memoryQuery(draft) : undefined;
}

export function memoryQuery(draft: Draft): { name: string } | undefined {
	const name = draft.payee.trim();
	return name === '' ? undefined : { name };
}

function rememberingOf(
	draft: Draft,
	world: World,
	choice: Choice | undefined
): Remembering | undefined {
	const query = memoryQuery(draft);
	if (choice?.kind !== 'category' || query === undefined || world.saved?.startingBalance) {
		return undefined;
	}
	const memory = world.payeeMemory;
	const remembered = memory.kind === 'loaded' && !memory.stale ? memory.data : undefined;
	return { payee: query.name, remembered, already: remembered === choice.categoryId };
}

function categoryIn(world: World, id: string): Id<'categories'> | undefined {
	if (id === '') return undefined;
	const { saved } = world;
	if (saved?.categoryId === id) return saved.categoryId;
	const savedLine = saved?.splits?.find((line) => line.categoryId === id);
	if (savedLine) return savedLine.categoryId;
	if (world.categories.kind !== 'loaded') return undefined;
	const catalog = world.categories.data;
	if (id === catalog.readyToAssignId) return catalog.readyToAssignId;
	return catalog.groups.flatMap((group) => group.categories).find((c) => c._id === id)?._id;
}

function selectionOf(draft: Draft, world: World): Selection {
	if (recallQuery(draft) === undefined) return draft.choice;
	const memory = world.payeeMemory;
	if (memory.kind === 'loading' || memory.stale) return { kind: 'recalling' };
	if (memory.kind === 'failed') {
		return {
			kind: 'recallFailed',
			message: "Budge couldn't look up this Payee's remembered Category. Pick one to save."
		};
	}
	if (memory.data === null) return { kind: 'uncategorized' };
	if (world.categories.kind === 'loading') return { kind: 'recalling' };
	if (world.categories.kind === 'failed') {
		return {
			kind: 'recallFailed',
			message: "Budge couldn't load the Categories. Pick Uncategorized or a Transfer to save."
		};
	}
	const remembered = categoryIn(world, memory.data);
	return remembered === undefined
		? { kind: 'uncategorized' }
		: { kind: 'category', categoryId: remembered };
}

export function optionOf(selection: Selection): string {
	switch (selection.kind) {
		case 'uncategorized':
			return UNCATEGORIZED_OPTION;
		case 'category':
			return selection.categoryId;
		case 'transfer':
			return TRANSFER_OPTION + selection.accountId;
		case 'split':
			return SPLIT_OPTION;
		case 'recalling':
		case 'recallFailed':
			return UNRESOLVED_OPTION;
	}
}

function choiceFor(option: string, world: World): Choice | undefined {
	if (option === UNCATEGORIZED_OPTION) return { kind: 'uncategorized' };
	if (option === SPLIT_OPTION) return { kind: 'split' };
	if (option.startsWith(TRANSFER_OPTION)) {
		const accountId = option.slice(TRANSFER_OPTION.length);
		const account = world.accounts.find((a) => a._id === accountId);
		return account && { kind: 'transfer', accountId: account._id };
	}
	const categoryId = categoryIn(world, option);
	return categoryId && { kind: 'category', categoryId };
}

function isCash(accounts: readonly AccountChoice[], accountId: string) {
	return accounts.some((account) => account._id === accountId && account.kind === 'cash');
}

function transferAccountsOf(draft: Draft, world: World) {
	const { accounts, saved } = world;
	if (saved?.splits) return [];
	if (saved !== undefined) {
		const amount = signedAmount(draft) ?? saved.amount;
		return rowTransferAccounts({ accountId: draft.accountId, amount }, accounts);
	}
	return isCash(accounts, draft.accountId)
		? accounts.filter((account) => account._id !== draft.accountId)
		: accounts.filter((account) => account.kind === 'cash');
}

function isCardPayment(draft: Draft, selection: Selection, accounts: readonly AccountChoice[]) {
	if (selection.kind !== 'transfer') return false;
	return !(isCash(accounts, draft.accountId) && isCash(accounts, selection.accountId));
}

export type RowChoice = Exclude<Choice, { readonly kind: 'split' }>;

export function savedOptionOf(saved: Pick<Saved, 'transfer' | 'splits' | 'categoryId'>): string {
	return optionOf(choiceOf(saved));
}

export function rowChoiceFor(option: string): RowChoice | undefined {
	if (option === UNCATEGORIZED_OPTION) return { kind: 'uncategorized' };
	if (option === SPLIT_OPTION || option === UNRESOLVED_OPTION) return undefined;
	if (option.startsWith(TRANSFER_OPTION)) {
		return { kind: 'transfer', accountId: option.slice(TRANSFER_OPTION.length) as Id<'accounts'> };
	}
	return { kind: 'category', categoryId: option as Id<'categories'> };
}

export function rowTransferAccounts(
	row: { readonly accountId: string; readonly amount: number },
	accounts: readonly AccountChoice[]
): AccountChoice[] {
	const fromCash = isCash(accounts, row.accountId);
	return accounts.filter((account) => {
		if (account._id === row.accountId) return false;
		if (fromCash) return account.kind === 'cash' || row.amount <= 0;
		return account.kind === 'cash' && row.amount >= 0;
	});
}

export function choose(draft: Draft, option: string, world: World): Draft {
	const choice = choiceFor(option, world);
	if (choice === undefined) return draft;
	if ((choice.kind === 'split' || choice.kind === 'transfer') && optionOf(draft.choice) === option)
		return draft;
	const previous = selectionOf(draft, world);
	let chosen: Draft = { ...draft, choice, picked: true, link: undefined };
	if (choice.kind === 'split' && draft.lines.length === 0) {
		const key = draft.nextLineKey;
		chosen = {
			...chosen,
			lines: [
				{
					key,
					categoryId: previous.kind === 'category' ? previous.categoryId : '',
					amount: '',
					memo: ''
				},
				{ key: key + 1, categoryId: '', amount: '', memo: '' }
			],
			nextLineKey: key + 2
		};
	}
	if (isCardPayment(chosen, choice, world.accounts)) {
		chosen.direction = isCash(world.accounts, chosen.accountId) ? 'outflow' : 'inflow';
	}
	return chosen;
}

export function addLine(draft: Draft): Draft {
	if (draft.lines.length >= SPLIT_LINE_LIMIT) return draft;
	const key = draft.nextLineKey;
	return {
		...draft,
		lines: [...draft.lines, { key, categoryId: '', amount: '', memo: '' }],
		nextLineKey: key + 1
	};
}

export function removeLine(draft: Draft, key: number): Draft {
	if (draft.lines.length <= 2) return draft;
	return { ...draft, lines: draft.lines.filter((line) => line.key !== key) };
}

export function fillRemainder(draft: Draft, key: number): Draft {
	const left = remainderOf(draft);
	const line = draft.lines.find((candidate) => candidate.key === key);
	if (left === undefined || left === 0 || line?.amount.trim() !== '') {
		return draft;
	}
	return {
		...draft,
		lines: draft.lines.map((candidate) =>
			candidate.key === key
				? { ...candidate, amount: formatCents(left).replace('$', '') }
				: candidate
		)
	};
}

export function chooseLink(draft: Draft, link: string): Draft {
	return { ...draft, link: { value: link, date: draft.date, amount: signedAmount(draft) } };
}

function signedAmount(draft: Draft) {
	const cents = parseCents(draft.amount);
	if (cents === undefined) return undefined;
	return draft.direction === 'outflow' ? -Math.abs(cents) : Math.abs(cents);
}

function newTransferSideOfImport(draft: Draft, world: World) {
	const { saved } = world;
	if (saved === undefined || saved.bankRows.length === 0) return undefined;
	const selection = selectionOf(draft, world);
	if (selection.kind !== 'transfer' || saved.transfer?.accountId === selection.accountId) {
		return undefined;
	}
	return transferAccountsOf(draft, world).find((account) => account._id === selection.accountId);
}

export function linkQuery(
	draft: Draft,
	world: World
): { transferAccountId: Id<'accounts'>; date: string; amount: number } | undefined {
	const other = newTransferSideOfImport(draft, world);
	const amount = signedAmount(draft);
	if (other === undefined || amount === undefined || !isIsoDate(draft.date)) return undefined;
	return { transferAccountId: other._id, date: draft.date, amount };
}

function remainderOf(draft: Draft) {
	const total = parseCents(draft.amount);
	if (total === undefined) return undefined;
	let left = Math.abs(total);
	for (const line of draft.lines) {
		const notFilledInYet = line.amount.trim() === '';
		const cents = notFilledInYet ? 0 : parseCents(line.amount);
		if (cents === undefined) return undefined;
		left -= cents;
	}
	return left;
}

function invalid(message: string, field: Field): Payload {
	return { kind: 'invalid', message, field };
}

function lineProblem(
	line: Draft['lines'][number],
	number: string,
	removable: boolean,
	world: World
): Payload | undefined {
	const categoryId = categoryIn(world, line.categoryId);
	const blank = line.amount.trim() === '';
	if (categoryId === undefined && line.categoryId === '' && blank) {
		const fix = removable ? 'Fill it in, or remove the line.' : 'Pick its Category and amount.';
		return invalid(`Line ${number} is empty. ${fix}`, { kind: 'lineCategory', key: line.key });
	}
	if (categoryId === undefined) {
		return invalid(`Pick a Category for line ${number}.`, { kind: 'lineCategory', key: line.key });
	}
	if (parseCents(line.amount) !== undefined) return undefined;
	return invalid(
		blank
			? `Enter line ${number}'s amount${removable ? ', or remove the line' : ''}.`
			: `Enter line ${number}'s amount, such as 12.50.`,
		{ kind: 'lineAmount', key: line.key }
	);
}

function withLastBlankFilled(draft: Draft, world: World): Draft {
	const blanks = draft.lines.filter((line) => line.amount.trim() === '');
	const [blank] = blanks;
	if (blanks.length !== 1 || blank === undefined) return draft;
	if (categoryIn(world, blank.categoryId) === undefined) return draft;
	return fillRemainder(draft, blank.key);
}

function splitsOf(typed: Draft, world: World) {
	const draft = withLastBlankFilled(typed, world);
	const splits = [];
	const removable = draft.lines.length > 2;
	for (const [index, line] of draft.lines.entries()) {
		const problem = lineProblem(line, String(index + 1), removable, world);
		if (problem !== undefined) return problem;
		const categoryId = categoryIn(world, line.categoryId);
		const cents = parseCents(line.amount);
		if (categoryId === undefined || cents === undefined) continue;
		const amount = draft.direction === 'outflow' ? -cents : cents;
		splits.push({ categoryId, amount, memo: line.memo });
	}
	const last = draft.lines.at(-1);
	const lastAmount: Field =
		last === undefined ? { kind: 'category' } : { kind: 'lineAmount', key: last.key };
	if (splits.length < 2) return invalid('A split needs two or more lines.', lastAmount);
	const remainder = remainderOf(draft) ?? 0;
	if (remainder > 0)
		return invalid(`${formatCents(remainder)} is still left to split.`, lastAmount);
	if (remainder < 0) {
		return invalid(`The lines are ${formatCents(-remainder)} over the amount.`, lastAmount);
	}
	return splits;
}

function resolvedChoice(selection: Selection): Choice | undefined {
	switch (selection.kind) {
		case 'recalling':
		case 'recallFailed':
			return undefined;
		default:
			return selection;
	}
}

function payloadOf(
	draft: Draft,
	world: World,
	choice: Choice,
	transferAccounts: readonly AccountChoice[],
	linked: TransferCandidate | undefined,
	remembering: Remembering | undefined
): Payload {
	const account = world.accounts.find((a) => a._id === draft.accountId);
	const amount = signedAmount(draft);
	if (!account) return invalid('Pick an Account.', { kind: 'account' });
	if (amount === undefined) {
		return invalid('Enter the amount, such as 12.50.', { kind: 'amount' });
	}
	const shared = { accountId: account._id, date: draft.date, amount, memo: draft.memo };
	switch (choice.kind) {
		case 'uncategorized':
			return { kind: 'ready', fields: { ...shared, payee: draft.payee } };
		case 'category':
			return {
				kind: 'ready',
				fields: {
					...shared,
					payee: draft.payee,
					categoryId: choice.categoryId,
					...(draft.remember && remembering?.already === false ? { rememberCategory: true } : {})
				}
			};
		case 'split': {
			const splits = splitsOf(draft, world);
			if ('kind' in splits) return splits;
			return { kind: 'ready', fields: { ...shared, payee: draft.payee, splits } };
		}
		case 'transfer': {
			const other = transferAccounts.find((a) => a._id === choice.accountId);
			if (!other) return invalid('Pick another Account to transfer with.', { kind: 'category' });
			const noPayeeOrCategory = { payee: '' };
			return {
				kind: 'ready',
				fields: {
					...shared,
					...noPayeeOrCategory,
					transferAccountId: other._id,
					...(linked === undefined
						? {}
						: { transferTransactionId: linked._id, expectedCandidateRevision: linked.revision })
				}
			};
		}
	}
}

function transferOf<Candidate extends TransferCandidate>(
	draft: Draft,
	world: World,
	lookup: Lookup<readonly Candidate[]>
): View<Candidate>['transfer'] {
	const query = linkQuery(draft, world);
	if (!query) return { kind: 'none' };
	if (lookup.kind === 'failed') return { kind: 'failed' };
	if (lookup.kind === 'loading' || lookup.stale) return { kind: 'loading' };
	const candidates = lookup.data.filter((candidate) => candidate._id !== world.saved?._id);
	const pick = draft.link;
	const chosen = pick?.date === query.date && pick.amount === query.amount ? pick.value : undefined;
	let link = '';
	if (chosen === undefined && candidates.length <= 1) link = candidates[0]?._id ?? NEW_SIDE;
	if (
		chosen !== undefined &&
		(chosen === NEW_SIDE || candidates.some((candidate) => candidate._id === chosen))
	)
		link = chosen;
	return { kind: 'loaded', candidates, link };
}

export function view<Candidate extends TransferCandidate>(
	draft: Draft,
	world: World,
	linkCandidates: Lookup<readonly Candidate[]>
): View<Candidate> {
	const selection = selectionOf(draft, world);
	const transferAccounts = transferAccountsOf(draft, world);
	const transfer = transferOf(draft, world, linkCandidates);
	const choice = resolvedChoice(selection);
	const remembering = rememberingOf(draft, world, choice);
	const waiting =
		transfer.kind === 'loading' ||
		transfer.kind === 'failed' ||
		(transfer.kind === 'loaded' && transfer.link === '');
	const linked =
		transfer.kind === 'loaded'
			? transfer.candidates.find((candidate) => candidate._id === transfer.link)
			: undefined;
	let payload: Payload;
	if (!isIsoDate(draft.date)) payload = invalid('Enter a real date.', { kind: 'date' });
	else if (choice === undefined || waiting) payload = { kind: 'waiting' };
	else payload = payloadOf(draft, world, choice, transferAccounts, linked, remembering);
	return {
		selection,
		remembering,
		transferAccounts,
		remainder: remainderOf(draft),
		transfer,
		payload
	};
}

export function savedCategoryOf(
	saved: Saved | undefined,
	categoryId: string
): { id: Id<'categories'>; name: string | undefined } | undefined {
	const savedLine = saved?.splits?.find((line) => line.categoryId === categoryId);
	if (savedLine) return { id: savedLine.categoryId, name: savedLine.categoryName };
	if (saved?.categoryId === categoryId) {
		return { id: saved.categoryId, name: saved.categoryName ?? undefined };
	}
	return undefined;
}

export function unlisted(catalog: Catalog | undefined, id: string | null | undefined): boolean {
	return (
		id !== null &&
		id !== undefined &&
		catalog !== undefined &&
		id !== catalog.readyToAssignId &&
		!catalog.groups.some((group) => group.categories.some((c) => c._id === id))
	);
}
