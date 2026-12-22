import { v } from 'convex/values';

import { localIsoDate, monthOf } from '../../src/lib/shared/domain/date';
import type { Id } from '../_generated/dataModel';
import { env, internalMutation, type MutationCtx } from '../_generated/server';
import { keyOf, lineCounted, type Counted } from '../transactions/totals';
import { publicError } from '../shared/errors';

const PAYEES = {
	paycheck: 'Sample Employer Payroll',
	rent: 'Sample Landlord',
	groceries: ['Sample Grocer', 'Sample Market'],
	transit: 'Sample Transit Pass',
	coffee: 'Sample Coffee Shop',
	dining: ['Sample Noodle Bar', 'Sample Taco Stand'],
	utilities: 'Sample Utility Co',
	warehouse: 'Sample Warehouse Club',
	interest: 'Savings Interest'
} as const;

const GROUPS = [
	{
		name: 'Bills',
		categories: [
			['Rent', 1_450_00],
			['Utilities', 130_00],
			['Phone', 45_00],
			['Internet', 60_00]
		]
	},
	{
		name: 'Everyday',
		categories: [
			['Groceries', 380_00],
			['Dining Out', 50_00],
			['Coffee', 20_00],
			['Transit', 100_00]
		]
	},
	{
		name: 'Savings Goals',
		categories: [
			['Emergency Fund', 500_00],
			['Vacation', 150_00],
			['Gifts', 50_00],
			['Car Repairs', 75_00]
		]
	}
] as const;

type CategoryName = (typeof GROUPS)[number]['categories'][number][0];

interface PlannedTransaction {
	accountId: Id<'accounts'>;
	date: string;
	amount: number;
	payee: string;
	cleared: boolean;
	categoryId?: Id<'categories'> | undefined;
	approved: boolean;
}

export const run = internalMutation({
	args: {},
	returns: v.null(),
	handler: async (ctx) => {
		await runSeed(ctx);
		return null;
	}
});

export async function runSeed(ctx: MutationCtx) {
	await requireEmptyBackend(ctx);

	const now = new Date(Date.now());
	const today = localIsoDate(now);
	const cutover = new Date(now.getFullYear(), now.getMonth() - 2, 1);
	const cutoverDate = localIsoDate(cutover);
	const months = [0, 1, 2].map((ago) =>
		monthOf(localIsoDate(new Date(now.getFullYear(), now.getMonth() - ago, 1)))
	);

	await ctx.db.insert('settings', { cutoverDate });
	const readyToAssignGroupId = await ctx.db.insert('categoryGroups', {
		name: 'Ready to Assign',
		position: -1,
		kind: 'readyToAssign'
	});
	const readyToAssign = await ctx.db.insert('categories', {
		groupId: readyToAssignGroupId,
		name: 'Ready to Assign',
		position: 0,
		kind: 'readyToAssign'
	});
	const category = await insertCategories(ctx, months);
	const to = (name: CategoryName) => category.get(name);

	const checking = await ctx.db.insert('accounts', { name: 'Checking', kind: 'cash', position: 0 });
	const savings = await ctx.db.insert('accounts', { name: 'Savings', kind: 'cash', position: 1 });
	const card = await ctx.db.insert('accounts', { name: 'Card', kind: 'creditCard', position: 2 });

	const paymentGroupId = await ctx.db.insert('categoryGroups', {
		name: 'Credit Card Payments',
		position: -1,
		kind: 'creditCardPayments'
	});
	const cardPaymentCategory = await ctx.db.insert('categories', {
		groupId: paymentGroupId,
		name: 'Card',
		position: 0,
		kind: 'creditCardPayment',
		accountId: card
	});

	const daysAgo = (days: number) =>
		localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
	const firstOfThisMonth = localIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
	const dayOf = (monthsLater: number, day: number) =>
		localIsoDate(new Date(cutover.getFullYear(), cutover.getMonth() + monthsLater, day));

	const planned = planDailyTransactions({
		cutover,
		today,
		firstOfThisMonth,
		daysAgo,
		checking,
		savings,
		card,
		readyToAssign,
		to
	});

	const diningOutActivityEvenOnTheFirstOfTheMonth = -28_50;
	planned.push({
		accountId: card,
		date: firstOfThisMonth,
		amount: diningOutActivityEvenOnTheFirstOfTheMonth,
		payee: PAYEES.dining[0],
		cleared: true,
		categoryId: to('Dining Out'),
		approved: true
	});

	const cardStatementRowsWaitingForReview: [string, number, string, boolean][] = [
		[daysAgo(1), -12_40, 'SAMPLE BOOKSHOP 0193', false],
		[daysAgo(2), -31_75, 'SAMPLE HARDWARE 2208', false],
		[daysAgo(3), -4_50, 'SAMPLE COFFEE SHOP 0042', true]
	];
	const reviewRows = cardStatementRowsWaitingForReview.map(([date, amount, bankText, matched]) => ({
		date,
		amount,
		bankText,
		matched,
		payee: matched ? PAYEES.coffee : bankText
	}));

	const payees = await insertPayees(ctx, planned, reviewRows);

	const startingBalances = [
		{ accountId: checking, amount: 2_418_37, categoryId: readyToAssign },
		{ accountId: savings, amount: 8_150_00, categoryId: readyToAssign },
		{ accountId: card, amount: -612_48, categoryId: cardPaymentCategory }
	];
	for (const { accountId, amount, categoryId } of startingBalances) {
		await ctx.db.insert('transactions', {
			accountId,
			date: cutoverDate,
			amount,
			categoryId,
			kind: 'startingBalance',
			cleared: 'cleared',
			approved: true,
			searchText: 'Starting Balance'
		});
	}

	const payeeField = (name: string) => {
		const payeeId = payees.get(name);
		return payeeId === undefined ? {} : { payeeId };
	};

	for (const row of planned) {
		await ctx.db.insert('transactions', {
			accountId: row.accountId,
			date: row.date,
			amount: row.amount,
			...payeeField(row.payee),
			...(row.categoryId === undefined ? {} : { categoryId: row.categoryId }),
			cleared: row.cleared ? 'cleared' : 'uncleared',
			approved: row.approved,
			searchText: row.payee
		});
	}

	for (const row of reviewRows) {
		const transactionId = await ctx.db.insert('transactions', {
			accountId: card,
			date: row.date,
			amount: row.amount,
			...payeeField(row.payee),
			cleared: 'cleared',
			approved: false,
			searchText: `${row.payee} ${row.bankText}`
		});
		await ctx.db.insert('imports', {
			source: 'csv',
			accountId: card,
			date: row.date,
			amount: row.amount,
			bankText: row.bankText,
			transactionId,
			matched: row.matched,
			state: 'linked'
		});
	}

	const transfers = [
		{ from: checking, into: savings, date: dayOf(0, 16), amount: 500_00 },
		{ from: checking, into: card, date: dayOf(1, 3), amount: 400_00 }
	];
	for (const { from, into, date, amount } of transfers) {
		const intoSide = await ctx.db.insert('transactions', {
			accountId: into,
			date,
			amount,
			cleared: 'cleared',
			approved: true,
			searchText: ''
		});
		const fromSide = await ctx.db.insert('transactions', {
			accountId: from,
			date,
			amount: -amount,
			cleared: 'cleared',
			approved: true,
			transferTransactionId: intoSide,
			searchText: ''
		});
		await ctx.db.patch('transactions', intoSide, { transferTransactionId: fromSide });
	}

	const splitDate = dayOf(1, 10);
	const splitLines: { categoryId: Id<'categories'>; amount: number; memo: string }[] = [];
	for (const [name, amount, memo] of [
		['Groceries', -54_15, 'Pantry restock'],
		['Gifts', -32_25, 'Birthday present']
	] as const) {
		const categoryId = to(name);
		if (categoryId !== undefined) splitLines.push({ categoryId, amount, memo });
	}
	const splitTransactionId = await ctx.db.insert('transactions', {
		accountId: card,
		date: splitDate,
		amount: -86_40,
		...payeeField(PAYEES.warehouse),
		split: true,
		cleared: 'cleared',
		approved: true,
		searchText: [PAYEES.warehouse, ...splitLines.map((line) => line.memo)].join(' ')
	});
	for (const { categoryId, amount, memo } of splitLines) {
		await ctx.db.insert('transactionSplits', {
			transactionId: splitTransactionId,
			categoryId,
			amount,
			memo,
			date: splitDate
		});
	}

	await ctx.db.insert('bankConnections', {
		name: 'Sample Bank (Sandbox)',
		status: 'ok' as const,
		lastSyncedAt: now.getTime() - 2 * 60 * 60_000,
		provider: { kind: 'sandbox' as const }
	});

	const totals = computeMonthlyTotals(
		cutoverDate,
		startingBalances,
		planned,
		reviewRows.map((row) => ({ accountId: card, date: row.date, amount: row.amount })),
		transfers,
		{ accountId: card, date: splitDate, lines: splitLines }
	);
	for (const total of totals) await ctx.db.insert('monthlyTotals', total);
}

async function requireEmptyBackend(ctx: MutationCtx) {
	if (env.BUDGE_PRODUCTION !== undefined) {
		throw publicError('FORBIDDEN', 'The seed never runs on production.');
	}
	const started =
		(await ctx.db.query('accounts').first()) !== null ||
		(await ctx.db.query('settings').first()) !== null;
	if (started) {
		throw publicError(
			'INVALID_INPUT',
			'The seed runs only on an empty backend, before any Account or cutover date.'
		);
	}
}

async function insertCategories(ctx: MutationCtx, months: readonly string[]) {
	const category = new Map<CategoryName, Id<'categories'>>();
	for (const [groupPosition, group] of GROUPS.entries()) {
		const groupId = await ctx.db.insert('categoryGroups', {
			name: group.name,
			position: groupPosition,
			kind: 'normal'
		});
		for (const [position, [name, monthly]] of group.categories.entries()) {
			const categoryId = await ctx.db.insert('categories', {
				groupId,
				name,
				position,
				kind: 'normal'
			});
			category.set(name, categoryId);
			for (const month of months) {
				await ctx.db.insert('assignments', { month, categoryId, amount: monthly });
			}
		}
	}
	return category;
}

async function insertPayees(
	ctx: MutationCtx,
	planned: readonly PlannedTransaction[],
	reviewRows: readonly { payee: string }[]
) {
	const lastCategory = new Map<string, Id<'categories'> | undefined>();
	for (const row of planned) {
		if (!lastCategory.has(row.payee)) lastCategory.set(row.payee, undefined);
		if (row.categoryId !== undefined) lastCategory.set(row.payee, row.categoryId);
	}
	for (const row of reviewRows) {
		if (!lastCategory.has(row.payee)) lastCategory.set(row.payee, undefined);
	}
	if (!lastCategory.has(PAYEES.warehouse)) lastCategory.set(PAYEES.warehouse, undefined);
	const payees = new Map<string, Id<'payees'>>();
	for (const [name, lastCategoryId] of lastCategory) {
		payees.set(
			name,
			await ctx.db.insert('payees', {
				name,
				...(lastCategoryId === undefined ? {} : { lastCategoryId })
			})
		);
	}
	return payees;
}

function planDailyTransactions(input: {
	cutover: Date;
	today: string;
	firstOfThisMonth: string;
	daysAgo: (days: number) => string;
	checking: Id<'accounts'>;
	savings: Id<'accounts'>;
	card: Id<'accounts'>;
	readyToAssign: Id<'categories'>;
	to: (name: CategoryName) => Id<'categories'> | undefined;
}): PlannedTransaction[] {
	const { cutover, today, firstOfThisMonth, daysAgo, checking, savings, card, readyToAssign, to } =
		input;
	const planned: PlannedTransaction[] = [];
	let fixedPseudoRandomState = 7;
	const next = (below: number) => {
		fixedPseudoRandomState = (fixedPseudoRandomState * 48_271) % 2_147_483_647;
		return fixedPseudoRandomState % below;
	};
	const push = (
		accountId: Id<'accounts'>,
		date: string,
		amount: number,
		payee: string,
		cleared: boolean,
		categoryId?: Id<'categories'>
	) => {
		planned.push({ accountId, date, amount, payee, cleared, categoryId, approved: true });
	};
	for (const day = new Date(cutover); localIsoDate(day) <= today; day.setDate(day.getDate() + 1)) {
		const date = localIsoDate(day);
		const dayOfMonth = day.getDate();
		const bankConfirmed = date < daysAgo(4) || date < firstOfThisMonth;
		const categorizeIfCleared = <T>(value: T) => (bankConfirmed ? value : undefined);
		if (dayOfMonth === 1) push(checking, date, -1_450_00, PAYEES.rent, bankConfirmed, to('Rent'));
		if (dayOfMonth === 1 || dayOfMonth === 15) {
			push(checking, date, 2_310_42, PAYEES.paycheck, bankConfirmed, readyToAssign);
		}
		if (dayOfMonth === 20) {
			push(
				checking,
				date,
				-(96_00 + next(40_00)),
				PAYEES.utilities,
				bankConfirmed,
				to('Utilities')
			);
		}
		if (dayOfMonth === 28) push(savings, date, 6_12, PAYEES.interest, bankConfirmed, readyToAssign);
		if (day.getDay() === 6) {
			const payee = PAYEES.groceries[next(2)] ?? '';
			push(card, date, -(48_00 + next(70_00)), payee, bankConfirmed, to('Groceries'));
		}
		if (day.getDay() === 1)
			push(checking, date, -25_00, PAYEES.transit, bankConfirmed, to('Transit'));
		if (next(3) === 0) {
			push(
				card,
				date,
				-(3_75 + next(3_00)),
				PAYEES.coffee,
				bankConfirmed,
				categorizeIfCleared(to('Coffee'))
			);
		}
		if (next(6) === 0) {
			const payee = PAYEES.dining[next(2)] ?? '';
			push(
				card,
				date,
				-(14_00 + next(30_00)),
				payee,
				bankConfirmed,
				categorizeIfCleared(to('Dining Out'))
			);
		}
	}
	return planned;
}

function computeMonthlyTotals(
	cutoverDate: string,
	startingBalances: readonly {
		accountId: Id<'accounts'>;
		amount: number;
		categoryId: Id<'categories'>;
	}[],
	planned: readonly PlannedTransaction[],
	reviewRows: readonly { accountId: Id<'accounts'>; date: string; amount: number }[],
	transfers: readonly {
		from: Id<'accounts'>;
		into: Id<'accounts'>;
		date: string;
		amount: number;
	}[],
	split: {
		accountId: Id<'accounts'>;
		date: string;
		lines: readonly { categoryId: Id<'categories'>; amount: number }[];
	}
) {
	const totals = new Map<string, ReturnType<typeof keyOf> & { amount: number; count: number }>();
	const add = (counted: Counted) => {
		const key = keyOf(counted);
		const id = `${key.month}|${key.accountId}|${key.bucket}`;
		const total = totals.get(id) ?? { ...key, amount: 0, count: 0 };
		total.amount += counted.amount;
		total.count += 1;
		totals.set(id, total);
	};
	for (const row of startingBalances) {
		add({
			accountId: row.accountId,
			date: cutoverDate,
			amount: row.amount,
			categoryId: row.categoryId
		});
	}
	for (const row of planned) {
		add({
			accountId: row.accountId,
			date: row.date,
			amount: row.amount,
			...(row.categoryId === undefined ? {} : { categoryId: row.categoryId })
		});
	}
	for (const row of reviewRows) add(row);
	for (const { from, into, date, amount } of transfers) {
		const transferId = '' as Id<'transactions'>;
		add({ accountId: into, date, amount, transferTransactionId: transferId });
		add({ accountId: from, date, amount: -amount, transferTransactionId: transferId });
	}
	for (const line of split.lines) {
		add(lineCounted({ accountId: split.accountId }, { ...line, date: split.date }));
	}
	return [...totals.values()];
}
