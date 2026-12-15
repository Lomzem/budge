import { v } from 'convex/values';

import { localIsoDate, monthOf } from '../src/lib/domain/dates';
import type { Id } from './_generated/dataModel';
import { env, internalMutation, type MutationCtx } from './_generated/server';
import { saveStartingBalance } from './lib/accounts';
import { ensureReadyToAssign } from './lib/categories';
import { rebuildMonthlyTotals } from './lib/monthlyTotals';
import { publicError } from './lib/publicError';
import { refreshDerivedFields } from './lib/transactions';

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

export const run = internalMutation({
	args: {},
	returns: v.null(),
	handler: async (ctx) => {
		await requireEmptyBackend(ctx);

		const now = new Date(Date.now());
		const today = localIsoDate(now);
		const cutover = new Date(now.getFullYear(), now.getMonth() - 2, 1);
		const cutoverDate = localIsoDate(cutover);
		await ctx.db.insert('settings', { cutoverDate });
		const readyToAssign = await ensureReadyToAssign(ctx);
		const months = [0, 1, 2].map((ago) =>
			monthOf(localIsoDate(new Date(now.getFullYear(), now.getMonth() - ago, 1)))
		);
		const category = await insertCategories(ctx, months);
		const to = (name: CategoryName) => category.get(name);

		const checking = await ctx.db.insert('accounts', {
			name: 'Checking',
			kind: 'cash',
			position: 0
		});
		const savings = await ctx.db.insert('accounts', { name: 'Savings', kind: 'cash', position: 1 });
		const card = await ctx.db.insert('accounts', { name: 'Card', kind: 'creditCard', position: 2 });

		const write = writer(ctx);
		await saveStartingBalance(ctx, checking, 2_418_37);
		await saveStartingBalance(ctx, savings, 8_150_00);
		await saveStartingBalance(ctx, card, -612_48);

		const daysAgo = (days: number) =>
			localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
		const firstOfThisMonth = localIsoDate(new Date(now.getFullYear(), now.getMonth(), 1));
		let fixedPseudoRandomState = 7;
		const next = (below: number) => {
			fixedPseudoRandomState = (fixedPseudoRandomState * 48_271) % 2_147_483_647;
			return fixedPseudoRandomState % below;
		};
		const writeBillsPaychecksAndSpendingOn = async (day: Date) => {
			const date = localIsoDate(day);
			const dayOfMonth = day.getDate();
			const bankConfirmed = date < daysAgo(4) || date < firstOfThisMonth;
			const categorizeIfCleared = <T>(value: T) => (bankConfirmed ? value : undefined);
			if (dayOfMonth === 1) {
				await write(checking, date, -1_450_00, PAYEES.rent, bankConfirmed, to('Rent'));
			}
			if (dayOfMonth === 1 || dayOfMonth === 15) {
				await write(checking, date, 2_310_42, PAYEES.paycheck, bankConfirmed, readyToAssign);
			}
			if (dayOfMonth === 20) {
				const amount = -(96_00 + next(40_00));
				await write(checking, date, amount, PAYEES.utilities, bankConfirmed, to('Utilities'));
			}
			if (dayOfMonth === 28) {
				await write(savings, date, 6_12, PAYEES.interest, bankConfirmed, readyToAssign);
			}
			if (day.getDay() === 6) {
				const payee = PAYEES.groceries[next(2)] ?? '';
				await write(card, date, -(48_00 + next(70_00)), payee, bankConfirmed, to('Groceries'));
			}
			if (day.getDay() === 1) {
				await write(checking, date, -25_00, PAYEES.transit, bankConfirmed, to('Transit'));
			}
			if (next(3) === 0) {
				const amount = -(3_75 + next(3_00));
				await write(
					card,
					date,
					amount,
					PAYEES.coffee,
					bankConfirmed,
					categorizeIfCleared(to('Coffee'))
				);
			}
			if (next(6) === 0) {
				const payee = PAYEES.dining[next(2)] ?? '';
				await write(
					card,
					date,
					-(14_00 + next(30_00)),
					payee,
					bankConfirmed,
					categorizeIfCleared(to('Dining Out'))
				);
			}
		};
		for (
			const day = new Date(cutover);
			localIsoDate(day) <= today;
			day.setDate(day.getDate() + 1)
		) {
			await writeBillsPaychecksAndSpendingOn(day);
		}
		const diningOutActivityEvenOnTheFirstOfTheMonth = -28_50;
		await write(
			card,
			firstOfThisMonth,
			diningOutActivityEvenOnTheFirstOfTheMonth,
			PAYEES.dining[0],
			true,
			to('Dining Out')
		);

		const cardStatementRowsWaitingForReview: [string, number, string, boolean][] = [
			[daysAgo(1), -12_40, 'SAMPLE BOOKSHOP 0193', false],
			[daysAgo(2), -31_75, 'SAMPLE HARDWARE 2208', false],
			[daysAgo(3), -4_50, 'SAMPLE COFFEE SHOP 0042', true]
		];
		for (const [date, amount, bankText, matched] of cardStatementRowsWaitingForReview) {
			const payeeNamedByBankTextUnlessMatchedToHandEnteredCoffee = matched
				? PAYEES.coffee
				: bankText;
			const transactionId = await write(
				card,
				date,
				amount,
				payeeNamedByBankTextUnlessMatchedToHandEnteredCoffee,
				true,
				undefined,
				false
			);
			await ctx.db.insert('imports', {
				source: 'csv',
				accountId: card,
				date,
				amount,
				bankText,
				transactionId,
				matched,
				state: 'linked'
			});
		}

		const transfer = async (
			from: Id<'accounts'>,
			into: Id<'accounts'>,
			date: string,
			amount: number
		) => {
			const intoSide = await ctx.db.insert('transactions', {
				accountId: into,
				date,
				amount,
				cleared: 'cleared',
				approved: true
			});
			const fromSide = await ctx.db.insert('transactions', {
				accountId: from,
				date,
				amount: -amount,
				cleared: 'cleared',
				approved: true,
				transferTransactionId: intoSide
			});
			await ctx.db.patch('transactions', intoSide, { transferTransactionId: fromSide });
		};
		const dayOf = (monthsLater: number, day: number) =>
			localIsoDate(new Date(cutover.getFullYear(), cutover.getMonth() + monthsLater, day));
		const dayAfterTheFirstMidMonthPaycheck = dayOf(0, 16);
		const earlyTheNextMonth = dayOf(1, 3);
		await transfer(checking, savings, dayAfterTheFirstMidMonthPaycheck, 500_00);
		await transfer(checking, card, earlyTheNextMonth, 400_00);

		const splitDate = dayOf(1, 10);
		const warehouseTripPartGroceriesPartGift = await ctx.db.insert('transactions', {
			accountId: card,
			date: splitDate,
			amount: -86_40,
			payeeId: await ctx.db.insert('payees', { name: PAYEES.warehouse }),
			split: true,
			cleared: 'cleared',
			approved: true
		});
		const lines: [CategoryName, number, string][] = [
			['Groceries', -54_15, 'Pantry restock'],
			['Gifts', -32_25, 'Birthday present']
		];
		for (const [name, amount, memo] of lines) {
			const categoryId = to(name);
			if (categoryId === undefined) continue;
			await ctx.db.insert('transactionSplits', {
				transactionId: warehouseTripPartGroceriesPartGift,
				categoryId,
				amount,
				memo,
				date: splitDate
			});
		}
		const sandboxConnectionShowingSyncHealthWithoutCallingPlaid = {
			name: 'Sample Bank (Sandbox)',
			status: 'ok' as const,
			lastSyncedAt: now.getTime() - 2 * 60 * 60_000,
			provider: { kind: 'sandbox' as const }
		};
		await ctx.db.insert('bankConnections', sandboxConnectionShowingSyncHealthWithoutCallingPlaid);

		const written: Id<'transactions'>[] = [];
		for await (const transaction of ctx.db.query('transactions')) written.push(transaction._id);
		for (const transactionId of written) await refreshDerivedFields(ctx, transactionId);
		await rebuildMonthlyTotals(ctx);
		return null;
	}
});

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

async function insertCategories(ctx: MutationCtx, months: string[]) {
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

function writer(ctx: MutationCtx) {
	const payees = new Map<string, Id<'payees'>>();
	return async (
		accountId: Id<'accounts'>,
		date: string,
		amount: number,
		payee: string,
		cleared: boolean,
		categoryId?: Id<'categories'>,
		approved = true
	) => {
		let payeeId = payees.get(payee);
		if (payeeId === undefined) {
			payeeId = await ctx.db.insert('payees', { name: payee });
			payees.set(payee, payeeId);
		}
		if (categoryId !== undefined) {
			await ctx.db.patch('payees', payeeId, { lastCategoryId: categoryId });
		}
		return await ctx.db.insert('transactions', {
			accountId,
			date,
			amount,
			payeeId,
			...(categoryId === undefined ? {} : { categoryId }),
			cleared: cleared ? 'cleared' : 'uncleared',
			approved
		});
	};
}
