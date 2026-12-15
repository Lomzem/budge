import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

import { accountKind } from './lib/accountKind';
import { proposalOutcome, transferOutcome } from './lib/agentProposal';
import { assignedMoney } from './lib/assignOperations';
import { webhookKeyValidator } from './lib/plaidWebhook';
import { targetValidator } from './lib/targets';

const clearedState = v.union(v.literal('uncleared'), v.literal('cleared'), v.literal('reconciled'));

const transferSideSnapshot = v.object({
	date: v.string(),
	payeeId: v.optional(v.id('payees')),
	categoryId: v.union(v.id('categories'), v.null()),
	memo: v.optional(v.string())
});

const transactionFields = {
	accountId: v.id('accounts'),
	date: v.string(),
	amount: v.number(),
	payeeId: v.optional(v.id('payees')),

	categoryId: v.optional(v.id('categories')),

	split: v.optional(v.literal(true)),
	memo: v.optional(v.string()),

	cleared: clearedState,

	approved: v.optional(v.boolean()),

	transferTransactionId: v.optional(v.id('transactions')),

	kind: v.optional(v.literal('startingBalance')),

	searchText: v.optional(v.string()),

	bankChange: v.optional(v.literal(true))
};

const storedTransaction = v.object(transactionFields);

export default defineSchema({
	settings: defineTable({
		cutoverDate: v.string()
	}),

	accounts: defineTable({
		name: v.string(),
		kind: accountKind,
		position: v.number(),

		lastReconciledOn: v.optional(v.string())
	}),

	categoryGroups: defineTable({
		name: v.string(),
		position: v.number(),
		kind: v.union(v.literal('normal'), v.literal('readyToAssign'), v.literal('creditCardPayments')),
		hidden: v.optional(v.boolean())
	}),

	categories: defineTable({
		groupId: v.id('categoryGroups'),
		name: v.string(),
		position: v.number(),
		kind: v.union(v.literal('normal'), v.literal('readyToAssign'), v.literal('creditCardPayment')),
		hidden: v.optional(v.boolean()),
		target: v.optional(targetValidator),

		accountId: v.optional(v.id('accounts'))
	})
		.index('by_group_position', ['groupId', 'position'])
		.index('by_account', ['accountId']),

	assignments: defineTable({
		month: v.string(),
		categoryId: v.id('categories'),
		amount: v.number()
	})
		.index('by_month_category', ['month', 'categoryId'])
		.index('by_category_month', ['categoryId', 'month']),

	payees: defineTable({
		name: v.string(),
		lastCategoryId: v.optional(v.id('categories'))
	}).index('by_name', ['name']),

	payeeRenames: defineTable({
		bankText: v.string(),
		payeeId: v.id('payees')
	}).index('by_bankText', ['bankText']),

	transactions: defineTable(transactionFields)
		.index('by_account_date', ['accountId', 'date'])
		.index('by_accountId_and_kind', ['accountId', 'kind'])

		.index('by_account_cleared_date', ['accountId', 'cleared', 'date'])
		.index('by_date', ['date'])
		.index('by_category_date', ['categoryId', 'date'])
		.index('by_payee_date', ['payeeId', 'date'])

		.index('by_approved_date', ['approved', 'date'])
		.index('by_account_approved_date', ['accountId', 'approved', 'date'])
		.index('by_bankChange_date', ['bankChange', 'date'])
		.index('by_accountId_bankChange_date', ['accountId', 'bankChange', 'date'])

		.searchIndex('search_text', {
			searchField: 'searchText',
			filterFields: ['accountId', 'categoryId', 'payeeId', 'split']
		}),

	transactionSplits: defineTable({
		transactionId: v.id('transactions'),
		categoryId: v.id('categories'),
		amount: v.number(),
		memo: v.optional(v.string()),
		date: v.string()
	})
		.index('by_category_date', ['categoryId', 'date'])
		.index('by_transaction', ['transactionId']),

	imports: defineTable({
		source: v.union(v.literal('plaid'), v.literal('qfx'), v.literal('csv')),

		sourceId: v.optional(v.string()),
		accountId: v.optional(v.id('accounts')),
		connectionAccountId: v.optional(v.id('connectionAccounts')),
		date: v.string(),
		amount: v.number(),
		bankText: v.string(),
		merchantName: v.optional(v.string()),
		transactionId: v.optional(v.id('transactions')),

		matched: v.boolean(),
		state: v.union(
			v.literal('linked'),
			v.literal('held'),
			v.literal('changed'),
			v.literal('removed')
		)
	})
		.index('by_account_source_sourceId_date', ['accountId', 'source', 'sourceId', 'date'])
		.index('by_transactionId_state', ['transactionId', 'state'])
		.index('by_state_transactionId', ['state', 'transactionId'])
		.index('by_connectionAccountId_state', ['connectionAccountId', 'state'])
		.index('by_connectionAccountId_sourceId', ['connectionAccountId', 'sourceId'])
		.index('by_connectionAccountId_accountId', ['connectionAccountId', 'accountId']),

	bankConnections: defineTable({
		name: v.string(),
		status: v.union(v.literal('ok'), v.literal('needsAttention')),
		lastSyncedAt: v.optional(v.number()),

		lastError: v.optional(v.object({ at: v.number(), message: v.string() })),

		syncLeaseUntil: v.optional(v.number()),
		syncRequestedDuringLease: v.optional(v.boolean()),
		attentionNotices: v.optional(v.number()),
		accountsCheckRequestedAt: v.optional(v.number()),
		consentExpiresAt: v.optional(v.number()),
		consentCheckedByLease: v.optional(v.number()),
		provider: v.union(
			v.object({
				kind: v.literal('plaid'),
				itemId: v.string(),
				encryptedToken: v.string(),

				cursor: v.optional(v.string()),

				updateStart: v.optional(v.union(v.string(), v.null()))
			}),
			v.object({ kind: v.literal('sandbox') })
		)
	}).index('by_itemId', ['provider.itemId']),

	webhookKeys: defineTable({
		kid: v.string(),
		key: v.union(webhookKeyValidator, v.null()),
		checkedAt: v.number()
	})
		.index('by_kid', ['kid'])
		.index('by_checkedAt', ['checkedAt']),

	webhookKeyLookups: defineTable({
		itemId: v.string(),
		lookedUpAt: v.number()
	})
		.index('by_itemId', ['itemId'])
		.index('by_lookedUpAt', ['lookedUpAt']),

	connectionAccounts: defineTable(
		v.union(
			v.object({
				connectionId: v.id('bankConnections'),
				externalId: v.string(),
				name: v.optional(v.string()),
				mask: v.optional(v.string()),
				state: v.literal('mapped'),
				accountId: v.id('accounts'),

				startingBalanceConfirmedFor: v.optional(v.string())
			}),
			v.object({
				connectionId: v.id('bankConnections'),
				externalId: v.string(),
				name: v.optional(v.string()),
				mask: v.optional(v.string()),

				kind: v.optional(accountKind),
				state: v.union(v.literal('held'), v.literal('ignored'))
			})
		)
	)
		.index('by_connection_externalId', ['connectionId', 'externalId'])
		.index('by_connectionId_state', ['connectionId', 'state'])
		.index('by_state', ['state'])
		.index('by_accountId', ['accountId']),

	cutoverMoves: defineTable({
		from: v.string(),
		to: v.string(),
		fingerprint: v.string(),
		state: v.union(v.literal('applied'), v.literal('undone'), v.literal('superseded')),
		startingBalances: v.array(
			v.object({
				transactionId: v.id('transactions'),
				before: v.union(storedTransaction, v.null()),
				after: storedTransaction
			})
		),
		assignments: v.array(
			v.object({ month: v.string(), categoryId: v.id('categories'), amount: v.number() })
		)
	}),

	cutoverMoveHistory: defineTable({
		moveId: v.id('cutoverMoves'),
		transactionId: v.id('transactions'),
		transaction: storedTransaction,
		lines: v.array(
			v.object({ categoryId: v.id('categories'), amount: v.number(), memo: v.optional(v.string()) })
		),
		bankRows: v.array(v.object({ bankRowId: v.id('imports'), matched: v.boolean() }))
	}).index('by_moveId', ['moveId']),

	agentRequests: defineTable({
		requestHash: v.string(),
		argsHash: v.string(),
		result: assignedMoney,
		expiresAt: v.number()
	})
		.index('by_requestHash', ['requestHash'])
		.index('by_expiresAt', ['expiresAt']),

	agentProposals: defineTable({
		proposalId: v.string(),
		changes: v.array(
			v.object({
				transactionId: v.id('transactions'),
				line: v.optional(v.number()),
				fromCategoryId: v.union(v.id('categories'), v.null()),
				toCategoryId: v.id('categories'),
				outcome: proposalOutcome
			})
		),
		transfers: v.optional(
			v.array(
				v.object({
					firstTransactionId: v.id('transactions'),
					secondTransactionId: v.id('transactions'),
					outcome: transferOutcome,
					applied: v.optional(
						v.object({
							firstRevision: v.string(),
							secondRevision: v.string(),
							first: transferSideSnapshot,
							second: transferSideSnapshot
						})
					)
				})
			)
		),
		createdGroups: v.array(v.object({ id: v.id('categoryGroups'), name: v.string() })),
		createdCategories: v.array(v.object({ id: v.id('categories'), name: v.string() })),
		undo: v.optional(
			v.object({
				restored: v.number(),
				keptTransactionIds: v.array(v.id('transactions')),
				removedCategories: v.array(v.string()),
				removedGroups: v.array(v.string())
			})
		)
	}).index('by_proposalId', ['proposalId']),

	monthlyTotals: defineTable({
		month: v.string(),
		accountId: v.id('accounts'),
		bucket: v.union(v.id('categories'), v.literal('uncategorized'), v.literal('transfer')),
		amount: v.number(),
		count: v.number()
	}).index('by_month_account_bucket', ['month', 'accountId', 'bucket'])
});
