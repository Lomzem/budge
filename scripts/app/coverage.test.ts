import { getFunctionName, type FunctionReference } from 'convex/server';
import { expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import { journeys } from '../../e2e/journeys';
import { findFixture } from './fixtures';

const {
	accounts,
	bankConnections,
	budget,
	categories,
	heldAccounts,
	imports,
	payees,
	settings,
	transactions
} = api;
type ReferenceRegistry = Record<string, FunctionReference<'query' | 'mutation' | 'action'>[]>;

const byJourney: ReferenceRegistry = {
	'accounts/savings-budget': [accounts.create, accounts.list],
	'accounts/start-edit': [accounts.setStartingBalance, accounts.startingBalance],
	'accounts/held-map': [heldAccounts.list, heldAccounts.map],
	'accounts/held-new-card': [heldAccounts.createAccount, heldAccounts.suggestStartingBalance],
	'accounts/setup-check': [heldAccounts.startingBalanceEvidence],
	'accounts/held-ignore': [heldAccounts.ignore],
	'bank-changes/take-the-banks': [imports.resolveBankChange],
	'budget/assign': [budget.month, budget.setAssigned],
	'budget/rta-recovery': [budget.applyPlan],
	'categories/manage': [
		categories.list,
		categories.createGroup,
		categories.create,
		categories.rename,
		categories.renameGroup,
		categories.move,
		categories.moveGroup,
		categories.setHidden,
		categories.setGroupHidden,
		categories.mergePreview,
		categories.remove,
		categories.removeGroup
	],
	'export/files': [api.export.tables, api.export.page],
	'imports/approve': [imports.preview, imports.commit, transactions.approve],
	'inspector/move-money': [budget.moveMoney],
	'inspector/cover-and-manage': [budget.cover],
	'payees/last-category': [payees.lastCategory, payees.list],
	'plaid/status': [bankConnections.list, bankConnections.service, bankConnections.syncNow],
	'plaid/attention': [bankConnections.reconnect],
	'plaid/sync-waiting': [bankConnections.syncAfterReconnect],
	'plaid/remove': [bankConnections.remove],
	'plaid/stop-and-bring-back': [heldAccounts.stopSyncing, heldAccounts.restore],
	'reconciliation/difference': [
		api.reconciliation.clearedBalance,
		api.reconciliation.reconcile,
		transactions.unlock
	],
	'settings/cutover': [settings.get, settings.setCutoverDate],
	'settings/later-start': [settings.previewLaterCutover],
	'settings/later-move': [settings.applyLaterCutover, settings.lastMove],
	'shell/navigate': [api.owner.whoami, transactions.unapprovedCount],
	'splits/lines': [transactions.update],
	'targets/monthly': [categories.setTarget, budget.assignNeeded],
	'transactions/create': [transactions.create, transactions.list],
	'transactions/categorize': [transactions.categorize],
	'transactions/approve-all-undo': [
		transactions.approveAll,
		transactions.approveMany,
		transactions.unapprove
	],
	'transactions/select-categorize': [transactions.categorizeMany, transactions.undoCategorizeMany],
	'transfers/pair': [transactions.remove],
	'transfers/import-link': [transactions.transferCandidates]
};

const bySuite: ReferenceRegistry = {
	'accounts.test.ts': [accounts.rename, accounts.reorder],
	'bankChanges.test.ts': [transactions.bankChangeCount],
	'budget.test.ts': [budget.fundTargets],
	'imports.test.ts': [imports.unmatch],
	'payees.test.ts': [payees.get],
	'plaidWebhook.test.ts': [bankConnections.connect, bankConnections.finishConnect],
	'search.test.ts': [payees.rename],
	'settings.test.ts': [settings.undoLaterCutover],
	'transactions.test.ts': [transactions.setCleared]
};

test('the registry names existing journeys, fixtures and Convex test files', () => {
	const names = new Set(journeys.map(({ name }) => name));
	expect(names.size).toBe(journeys.length);
	for (const { fixture } of journeys) expect(findFixture(fixture), fixture).toBeDefined();
	for (const name of Object.keys(byJourney)) expect(names.has(name), name).toBe(true);
	const suites = import.meta.glob('../../convex/**/*.test.ts');
	for (const file of Object.keys(bySuite))
		expect(suites['../../convex/' + file], file).toBeDefined();
});

test('the registry contains exactly the public Convex function references', async () => {
	const registered = new Set(
		[...Object.values(byJourney), ...Object.values(bySuite)].flat().map(getFunctionName)
	);
	const modules = import.meta.glob<Record<string, unknown>>([
		'../../convex/**/*.ts',
		'!../../convex/_generated/**',
		'!../../convex/**/*.test.ts',
		'!../../convex/**/*.config.ts',
		'!../../convex/**/*.helper.ts'
	]);
	const exposed = new Set<string>();
	for (const [path, load] of Object.entries(modules)) {
		for (const [name, fn] of Object.entries(await load())) {
			if (typeof fn === 'function' && 'isPublic' in fn && fn.isPublic === true) {
				exposed.add(path.slice('../../convex/'.length, -3) + ':' + name);
			}
		}
	}
	expect(exposed).toEqual(registered);
});
