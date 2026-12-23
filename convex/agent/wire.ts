import { paginationResultValidator } from 'convex/server';
import { type Infer, v } from 'convex/values';

import type { Id } from '../_generated/dataModel';
import type { accountRows } from '../accounts/model';
import type { budgetMonth, StoredTarget } from '../budget/model';
import type { categoryTree } from '../categories/model';
import { transactionRow } from '../transactions/functions';
import type { AssignedMoney } from './budget';

const agentTransactionPage = paginationResultValidator(
	v.object({ ...transactionRow.fields, revision: v.string() })
);

export const transactionsAnswer = v.union(v.object({ refused: v.string() }), agentTransactionPage);

export type TransactionsAnswer = Infer<typeof transactionsAnswer>;

type BudgetMonth = Infer<typeof budgetMonth>;
type CategoryBudget = BudgetMonth['hidden'][number];
type TransactionPage = Infer<typeof agentTransactionPage>;
type TransactionRow = TransactionPage['page'][number];

const dollars = (cents: number) => cents / 100;

const textOrNull = (text: string | null) => (text === null || text === '' ? null : text);

export function accountsForAgent(rows: Infer<typeof accountRows>) {
	return {
		accounts: rows.map(({ _id, balance, ...account }) => ({
			id: _id,
			...account,
			balance: dollars(balance)
		}))
	};
}

const targetForAgent = (target: StoredTarget) => ({ ...target, amount: dollars(target.amount) });

function categoryForAgent(category: CategoryBudget) {
	const { target, payment, history } = category;
	return {
		...category,
		priorAvailable: dollars(category.priorAvailable),
		assigned: dollars(category.assigned),
		activity: dollars(category.activity),
		available: dollars(category.available),
		target: target && {
			...target,
			definition: targetForAgent(target.definition),
			needed: dollars(target.needed)
		},
		payment: payment && {
			waitingOn: payment.waitingOn.map((c) => ({ ...c, amount: dollars(c.amount) })),
			uncovered: dollars(payment.uncovered)
		},
		history: {
			lastMonthAssigned: dollars(history.lastMonthAssigned),
			lastMonthSpent: dollars(history.lastMonthSpent),
			avgAssigned: dollars(history.avgAssigned),
			avgSpent: dollars(history.avgSpent),
			overfunded: dollars(history.overfunded)
		}
	};
}

export function budgetForAgent({
	readyToAssignId,
	...month
}: BudgetMonth & { readyToAssignId: Id<'categories'> | null }) {
	return {
		...month,
		readyToAssign: {
			id: readyToAssignId,
			amount: dollars(month.readyToAssign.amount),
			uncategorized: dollars(month.readyToAssign.uncategorized)
		},
		groups: month.groups.map((group) => ({
			...group,
			assigned: dollars(group.assigned),
			activity: dollars(group.activity),
			available: dollars(group.available),
			categories: group.categories.map(categoryForAgent)
		})),
		hidden: month.hidden.map(categoryForAgent),
		overspent: month.overspent.map((c) => ({ ...c, available: dollars(c.available) })),
		upcoming: month.upcoming.map((c) => ({ ...c, amount: dollars(c.amount) }))
	};
}

export function categoriesForAgent({ readyToAssignId, groups }: Infer<typeof categoryTree>) {
	return {
		readyToAssignId,
		groups: groups.map(({ _id, categories, ...group }, groupPosition) => ({
			id: _id,
			...group,
			position: groupPosition,
			categories: categories.map(({ _id: id, ...category }, position) => ({
				id,
				...category,
				position
			}))
		}))
	};
}

export function targetsForAgent({
	targets
}: {
	targets: { categoryId: Id<'categories'>; target: StoredTarget | null }[];
}) {
	return {
		targets: targets.map(({ categoryId, target }) => ({
			categoryId,
			target: target && targetForAgent(target)
		}))
	};
}

export function assignedMoneyForAgent({
	month,
	readyToAssign,
	results,
	updatedCategories
}: AssignedMoney) {
	return {
		month,
		readyToAssign: dollars(readyToAssign),
		results: results.map((result) => ({ ...result, amount: dollars(result.amount) })),
		updatedCategories: updatedCategories.map(({ categoryId, assigned, available }) => ({
			categoryId,
			assigned: dollars(assigned),
			available: dollars(available)
		}))
	};
}

function kindOf(row: TransactionRow) {
	if (row.startingBalance) return 'startingBalance';
	if (row.transfer !== null) return 'transfer';
	return row.splits === null ? 'normal' : 'split';
}

function transactionForAgent(row: TransactionRow) {
	return {
		id: row._id,
		revision: row.revision,
		date: row.date,
		kind: kindOf(row),
		account: { id: row.accountId, name: row.accountName },
		payee: row.payeeName,
		category: row.categoryId === null ? null : { id: row.categoryId, name: row.categoryName ?? '' },
		amount: dollars(row.amount),
		memo: textOrNull(row.memo),
		cleared: row.cleared,
		reconciled: row.reconciled,
		approved: row.approved,
		transferAccount: row.transfer && { id: row.transfer.accountId, name: row.transfer.accountName },
		splits: (row.splits ?? []).map((line) => ({
			category: { id: line.categoryId, name: line.categoryName },
			amount: dollars(line.amount),
			memo: textOrNull(line.memo)
		})),
		bankText: row.bankRows.map((bankRow) => bankRow.bankText)
	};
}

export function transactionsForAgent(page: TransactionPage) {
	return {
		transactions: page.page.map(transactionForAgent),
		nextCursor: page.isDone ? null : page.continueCursor
	};
}
