import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import {
	MAX_APPROVAL_TRANSACTIONS,
	MAX_ASSIGN_OPERATIONS,
	MAX_ASSIGN_REQUEST_ID_LENGTH,
	MAX_CATEGORY_OPERATIONS,
	MAX_TARGETS,
	MIN_BATCH_ITEMS
} from '../../convex/lib/agentLimits';
import { isWholeCents, MAX_DOLLARS } from '../../convex/lib/agentBody';
import { NEW_NAME_LIMIT, PROPOSAL_CHANGE_LIMIT, PROPOSAL_ID } from '../../convex/lib/agentProposal';
import { TRANSACTIONS_LIMIT } from '../../convex/lib/agentQuery';
import { MAX_REPEAT_MONTHS } from '../../src/lib/features/budget/domain/budget';
import { MATCH_WINDOW_DAYS } from '../../src/lib/features/imports/domain/matcher';

import { agentCommand, readAgentConfig } from './config';

const MONEY_NOTE =
	'Amounts are dollars; negative amounts are outflows. Every Category, Account, and Transaction carries its ID.';

function localDate(now = new Date()) {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function answer(text: string, isError = false) {
	return { content: [{ type: 'text' as const, text }], isError };
}

type Parameters = Record<string, string | number | boolean | undefined>;

async function callBudge(path: string, request: { parameters?: Parameters; body?: unknown }) {
	const config = readAgentConfig();
	if (config === undefined) {
		return answer(
			'Budge agent access is not set up. Ask the owner to run `bun run agent setup`.',
			true
		);
	}
	const url = new URL(path, config.siteUrl);
	for (const [name, value] of Object.entries(request.parameters ?? {})) {
		if (value !== undefined) url.searchParams.set(name, String(value));
	}
	const authorization = `Bearer ${config.key}`;
	const response = await fetch(
		url,
		request.body === undefined
			? { headers: { authorization } }
			: {
					method: 'POST',
					headers: { authorization, 'content-type': 'application/json' },
					body: JSON.stringify(request.body)
				}
	);
	if (response.status === 401) {
		return answer(
			`Budge refused the Agent Key. Ask the owner to run ${agentCommand('setup', config.target)} to issue a new one.`,
			true
		);
	}
	const body = await response.text();
	return response.ok
		? answer(body)
		: answer(`Budge answered ${String(response.status)}: ${body}`, true);
}

async function readBudge(path: string, parameters: Parameters) {
	return await callBudge(path, { parameters });
}

const readOnly = { readOnlyHint: true, openWorldHint: false };
const noArguments = z.strictObject({});

const isoMonth = z.string().regex(/^\d{4}-\d{2}$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const proposalId = z
	.string()
	.regex(PROPOSAL_ID)
	.describe('an ID you choose for this proposal: letters, digits, and . _ : -');

const APPLY_DESCRIPTION = [
	'Recategorize Transactions and link imported Transfers in one Categorization Proposal that budge_undo_proposal can undo.',
	'Include only changes you are sure of. Leave out Transactions you are unsure of and ask the owner about them instead of guessing.',
	'Each item in changes names a Transaction, the Category you read for it (fromCategoryId, null when it had none), and either an existing toCategoryId or a toNewCategory listed in newCategories. Inflows (positive amounts) may target Ready to Assign using readyToAssign.id from budge_budget_month; outflows cannot. For a split Transaction, give line: the position of the split line in the splits you read, counting from 0.',
	`Each item in transfers links two imported Transactions (such as a card payment) as one Transfer, naming first and second with each side’s transactionId and revision from budge_transactions. Both sides must be imported Transactions (each with a Bank Row) in different Accounts (at least one Cash Account; card payments move money out of a Cash Account) with opposite amounts within ${String(MATCH_WINDOW_DAYS)} days, and neither may already be a Transfer, Split, or Starting Balance. The linked Transfer takes first’s date and memo and keeps both Accounts’ balances, Cleared status, approval, and Bank Rows.`,
	`Prefer existing Categories. A new Category or Category Group whose name matches an existing one, ignoring case, refuses the whole proposal. A proposal must list at least one item across changes and transfers, up to ${String(PROPOSAL_CHANGE_LIMIT)} total.`,
	'Budge never changes Remembered Categories or approval; category changes keep amount, date, Account, Payee, and split amounts as they are. Approve Transactions with budge_approve_transactions.',
	'Each change answers with an outcome: applied; changed (the Transaction or split line no longer has the Category you read, or no longer exists; read it again); transfer and startingBalance (these take no Category); split (name a line); notAllowed (the target is hidden, in a hidden Group, removed, a Credit Card Payment Category, or Ready to Assign for a non-inflow). Each transfer answers with: applied; changed (either side is gone or changed since read); transfer, startingBalance, or split (either side is one); notEligible (failed Transfer eligibility or second is Reconciled on a different date).',
	'Sending the same id again answers with the first result and changes nothing, so retry with the same id after a failure.'
].join(' ');

const transferSide = z.strictObject({
	transactionId: z.string(),
	revision: z.string().describe('revision returned by budge_transactions')
});

const MANAGE_CATEGORIES_DESCRIPTION = [
	'Create, rename, reorder, hide, unhide, and remove Category Groups and Categories in one atomic batch. Budge applies the operations in order; if any operation is refused, it changes nothing and answers with the refused operation and why.',
	'Read budge_categories first for IDs and positions. Name an existing item by its ID, or a Group or Category an earlier operation in this batch created by its name (newGroup, destinationNewGroup, destinationNewCategory).',
	'A new or renamed Group or Category may not share a name with any Group or Category, ignoring case; changing only the case of its own name is allowed. Ready to Assign and Credit Card Payment Groups and Categories cannot be changed.',
	'index is a position among siblings counting from 0 and includes hidden items. moveCategory without index puts the Category last in its new Group; without a Group it reorders within its own Group.',
	'removeGroup needs a destination Group for its Categories unless it is empty. removeCategory is irreversible: it moves all the Category’s Transactions, split lines, and Assigned amounts into the destination Category and deletes it.',
	'Answers with created (IDs of new Groups and Categories) and the updated groups in Budget order.'
].join(' ');

const groupId = z.string().describe('an existing Category Group ID');
const categoryId = z.string().describe('an existing Category ID');
const newGroup = z.string().describe('name of a Group created earlier in this batch');
const position = z.number().int().min(0).describe('position among siblings, from 0');

type Fields = Record<string, unknown>;
const given = (operation: Fields, field: string) => operation[field] !== undefined;
const exactlyOne = (a: string, b: string) => (operation: Fields) =>
	given(operation, a) !== given(operation, b);
const notBoth = (a: string, b: string) => (operation: Fields) =>
	!(given(operation, a) && given(operation, b));

const categoryOperation = z.discriminatedUnion('op', [
	z.strictObject({ op: z.literal('createGroup'), name: z.string() }),
	z.strictObject({ op: z.literal('renameGroup'), groupId, name: z.string() }),
	z.strictObject({ op: z.literal('moveGroup'), groupId, index: position }),
	z.strictObject({ op: z.literal('setGroupHidden'), groupId, hidden: z.boolean() }),
	z
		.strictObject({
			op: z.literal('removeGroup'),
			groupId,
			destinationGroupId: z
				.string()
				.optional()
				.describe('existing Category Group ID where its Categories go'),
			destinationNewGroup: z
				.string()
				.optional()
				.describe('name of a Group created earlier in this batch where its Categories go')
		})
		.refine(notBoth('destinationGroupId', 'destinationNewGroup'), {
			message: 'removeGroup takes destinationGroupId or destinationNewGroup, not both.'
		}),
	z
		.strictObject({
			op: z.literal('createCategory'),
			name: z.string(),
			groupId: groupId.optional(),
			newGroup: newGroup.optional()
		})
		.refine(exactlyOne('groupId', 'newGroup'), {
			message: 'createCategory needs exactly one of groupId or newGroup.'
		}),
	z.strictObject({ op: z.literal('renameCategory'), categoryId, name: z.string() }),
	z
		.strictObject({
			op: z.literal('moveCategory'),
			categoryId,
			groupId: groupId.optional(),
			newGroup: newGroup.optional(),
			index: position.optional()
		})
		.refine(notBoth('groupId', 'newGroup'), {
			message: 'moveCategory takes groupId or newGroup, not both.'
		})
		.refine((operation) => ['groupId', 'newGroup', 'index'].some((f) => given(operation, f)), {
			message: 'moveCategory needs a Group (groupId or newGroup), an index, or both.'
		}),
	z.strictObject({ op: z.literal('setCategoryHidden'), categoryId, hidden: z.boolean() }),
	z
		.strictObject({
			op: z.literal('removeCategory'),
			categoryId,
			destinationId: categoryId.optional().describe('the Category that takes its history'),
			destinationNewCategory: z
				.string()
				.optional()
				.describe('name of a Category created earlier in this batch that takes its history')
		})
		.refine(exactlyOne('destinationId', 'destinationNewCategory'), {
			message: 'removeCategory needs exactly one of destinationId or destinationNewCategory.'
		})
]);

const SET_TARGETS_DESCRIPTION = [
	'Set, replace, or clear the Target on normal Categories in one atomic batch. If any item is refused, Budge changes nothing and answers with the refused item and why.',
	'A monthly Target asks for amount each month: refill tops Available up to amount, setAside assigns amount every month; dueDay (1 to 31) is optional. A byDate Target asks for amount by firstDate, optionally repeating every everyMonths months.',
	'amount is dollars above 0 with at most two decimal places. A new Target needs a visible Category in a visible Group; target null clears a Target, hidden or not. Ready to Assign and Credit Card Payment Categories take no Target.',
	'Answers with each Category and its Target in dollars, matching target.definition in budge_budget_month.'
].join(' ');

const signedDollars = z
	.number()
	.min(-MAX_DOLLARS)
	.max(MAX_DOLLARS)
	.refine(isWholeCents, 'Amounts must be whole cents.');
const dollars = signedDollars.positive().describe('dollars, at most two decimal places');

const ASSIGN_MONEY_DESCRIPTION = [
	'Send a new requestId per intended batch. Reuse it only to retry the same batch with the same Agent Key within seven days. Without it, each call applies the batch again.',
	'Assign money in one month in one atomic batch. Budge applies the operations in order, so a later cover or assignNeeded sees the earlier ones. If any operation is refused, Budge changes nothing and answers with the refused operation and why.',
	'setAssigned sets a Category’s Assigned to amount. moveMoney moves amount from one Category’s Assigned to another’s. cover adds what brings the Category’s Available up to $0, taken from fromCategoryId when given, else from Ready to Assign. assignNeeded adds, from Ready to Assign, what the Category’s Target still needs or what a Credit Card Payment Category leaves uncovered.',
	'Guardrail: Budge refuses a batch that leaves Ready to Assign below $0, or leaves a Category whose Assigned it changes with Available below $0 in month or any later month, unless that amount was already that low before the batch. Moving money between Categories and unassigning stay allowed while Ready to Assign is negative.',
	'Amounts are dollars with at most two decimal places. Normal and Credit Card Payment Categories take money, hidden ones included; Ready to Assign does not. month is the cutover month or later. Ready to Assign leaves out inflows dated after the owner’s local date (Budge supplies it), as in budge_budget_month.',
	'Answers with Ready to Assign, the amount each operation applied, and the new Assigned and Available of each Category the batch names, in dollars.'
].join(' ');

const assignOperation = z.discriminatedUnion('op', [
	z.strictObject({
		op: z.literal('setAssigned'),
		categoryId,
		amount: signedDollars.describe('the new Assigned amount in dollars; lowering it releases money')
	}),
	z.strictObject({
		op: z.literal('moveMoney'),
		fromCategoryId: categoryId,
		toCategoryId: categoryId,
		amount: dollars
	}),
	z.strictObject({
		op: z.literal('cover'),
		categoryId: categoryId.describe('the overspent Category'),
		fromCategoryId: categoryId
			.optional()
			.describe('the Category that gives the money; omit to use Ready to Assign')
	}),
	z.strictObject({ op: z.literal('assignNeeded'), categoryId })
]);

const APPROVE_DESCRIPTION = [
	'Approve or unapprove Transactions in one atomic batch: approved true approves them, false returns them to Unapproved.',
	'Budge changes only approval. Category, Payee, memo, amount, date, Cleared, Remembered Categories, and Bank Changes stay as they are.',
	'Reconciled Transactions cannot be unapproved: a batch that unapproves one changes nothing. List each Transaction once.',
	'Answers with updatedCount, the number of Transactions whose approval changed; Transactions that already had it do not count.'
].join(' ');

const target = z.discriminatedUnion('kind', [
	z.strictObject({
		kind: z.literal('monthly'),
		amount: dollars,
		mode: z.enum(['refill', 'setAside']),
		dueDay: z.number().int().min(1).max(31).optional().describe('day of the month it is due')
	}),
	z.strictObject({
		kind: z.literal('byDate'),
		amount: dollars,
		firstDate: isoDate.describe('YYYY-MM-DD the amount is due'),
		everyMonths: z
			.number()
			.int()
			.min(1)
			.max(MAX_REPEAT_MONTHS)
			.optional()
			.describe('repeat interval in months; omit for one time')
	})
]);

function registerBudgetTools(server: McpServer) {
	server.registerTool(
		'budge_manage_categories',
		{
			title: 'Manage Budge Categories',
			description: MANAGE_CATEGORIES_DESCRIPTION,
			inputSchema: z.strictObject({
				operations: z.array(categoryOperation).min(MIN_BATCH_ITEMS).max(MAX_CATEGORY_OPERATIONS)
			}),
			annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false }
		},
		async ({ operations }) => await callBudge('/agent/categories', { body: { operations } })
	);

	server.registerTool(
		'budge_set_targets',
		{
			title: 'Set Budge Targets',
			description: SET_TARGETS_DESCRIPTION,
			inputSchema: z.strictObject({
				targets: z
					.array(
						z.strictObject({ categoryId, target: target.nullable().describe('null clears it') })
					)
					.min(MIN_BATCH_ITEMS)
					.max(MAX_TARGETS)
			}),
			annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }
		},
		async ({ targets }) => await callBudge('/agent/targets', { body: { targets } })
	);

	server.registerTool(
		'budge_assign_money',
		{
			title: 'Assign Budge money',
			description: ASSIGN_MONEY_DESCRIPTION,
			inputSchema: z.strictObject({
				month: isoMonth.describe('YYYY-MM'),
				requestId: z.string().max(MAX_ASSIGN_REQUEST_ID_LENGTH).regex(/\S/).optional(),
				operations: z.array(assignOperation).min(MIN_BATCH_ITEMS).max(MAX_ASSIGN_OPERATIONS)
			}),
			annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false }
		},
		async ({ month, requestId, operations }) =>
			await callBudge('/agent/budget/assign', {
				body: { month, today: localDate(), requestId, operations }
			})
	);

	server.registerTool(
		'budge_approve_transactions',
		{
			title: 'Approve Budge Transactions',
			description: APPROVE_DESCRIPTION,
			inputSchema: z.strictObject({
				transactionIds: z.array(z.string()).min(MIN_BATCH_ITEMS).max(MAX_APPROVAL_TRANSACTIONS),
				approved: z.boolean().describe('true approves; false unapproves')
			}),
			annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }
		},
		async ({ transactionIds, approved }) =>
			await callBudge('/agent/transactions/approval', { body: { transactionIds, approved } })
	);
}

function registerProposalTools(server: McpServer) {
	server.registerTool(
		'budge_apply_proposal',
		{
			title: 'Apply a Budge Categorization Proposal',
			description: APPLY_DESCRIPTION,
			inputSchema: z.strictObject({
				id: proposalId,
				newGroups: z
					.array(z.string())
					.max(NEW_NAME_LIMIT)
					.optional()
					.describe('new Category Group names'),
				newCategories: z
					.array(
						z.strictObject({
							name: z.string(),
							groupId: z.string().optional().describe('an existing Category Group'),
							newGroup: z.string().optional().describe('a name from newGroups')
						})
					)
					.max(NEW_NAME_LIMIT)
					.optional(),
				changes: z
					.array(
						z.strictObject({
							transactionId: z.string(),
							line: z.number().int().min(0).optional().describe('split line position, from 0'),
							fromCategoryId: z.string().nullable(),
							toCategoryId: z.string().optional(),
							toNewCategory: z.string().optional().describe('a name from newCategories')
						})
					)
					.max(PROPOSAL_CHANGE_LIMIT)
					.optional(),
				transfers: z
					.array(
						z.strictObject({
							first: transferSide.describe(
								'imported Transaction whose date and memo the Transfer keeps'
							),
							second: transferSide.describe('matching imported Transaction in the other Account')
						})
					)
					.max(PROPOSAL_CHANGE_LIMIT)
					.optional()
					.describe('pairs of imported Transactions to link as Transfers')
			}),
			annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }
		},
		async (proposal) => await callBudge('/agent/proposals', { body: proposal })
	);

	server.registerTool(
		'budge_undo_proposal',
		{
			title: 'Undo a Budge Categorization Proposal',
			description:
				"Undo an applied Categorization Proposal. Budge restores only the Transactions that still have the Category the proposal gave them and the linked Transfer pairs whose sides still match the applied result; it keeps the owner's later changes and reports them in keptTransactionIds. It removes the new Categories and Category Groups the proposal added unless something now uses them. Undoing the same id again answers with the first result.",
			inputSchema: z.strictObject({ id: proposalId }),
			annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }
		},
		async ({ id }) => await callBudge('/agent/proposals/undo', { body: { id } })
	);

	server.registerTool(
		'budge_proposals',
		{
			title: 'Budge Categorization Proposals',
			description:
				'The 20 most recent applied Categorization Proposals, newest first, with when each was applied, how many changes it applied and refused, and whether it was undone. Use it to find the id of a proposal to undo.',
			inputSchema: noArguments,
			annotations: readOnly
		},
		async () => await readBudge('/agent/proposals', {})
	);
}

export function agentToolServer() {
	const server = new McpServer({ name: 'budge', version: '1.0.0' });

	server.registerTool(
		'budge_budget_month',
		{
			title: 'Budge budget month',
			description: `The owner's budget for one month: Ready to Assign (with its Category id for inflows), each Category Group and Category with Assigned, Activity, Available, and Target, hidden Categories, Overspending, and upcoming Targets. ${MONEY_NOTE}`,
			inputSchema: z.strictObject({
				month: isoMonth.optional().describe('YYYY-MM; defaults to this month')
			}),
			annotations: readOnly
		},
		async ({ month }) =>
			await readBudge('/agent/budget', {
				month: month ?? localDate().slice(0, 7),
				today: localDate()
			})
	);

	server.registerTool(
		'budge_categories',
		{
			title: 'Budge Categories',
			description:
				"The owner's Category Groups and their Categories in Budget order, including hidden and empty Groups. Each has id, name, hidden, and position (its order among its siblings, from 0). hidden is each item's own flag; a hidden Group also hides its Categories. readyToAssignId is the Ready to Assign Category, or null before the budget has one.",
			inputSchema: noArguments,
			annotations: readOnly
		},
		async () => await readBudge('/agent/categories', {})
	);

	server.registerTool(
		'budge_accounts',
		{
			title: 'Budge Accounts',
			description: `The owner's Accounts with kind (cash or creditCard), balance, and last Reconciliation date. ${MONEY_NOTE}`,
			inputSchema: noArguments,
			annotations: readOnly
		},
		async () => await readBudge('/agent/accounts', {})
	);

	server.registerTool(
		'budge_transactions',
		{
			title: 'Budge Transactions',
			description: `One page of the owner's Transactions, newest first (best matches first when you pass search). Each row has id, revision, date, kind (normal, split, transfer, startingBalance), Account, Payee, Category, amount, memo, cleared, reconciled, approved, split lines, transfer Account, and Bank Text. Pass nextCursor back as cursor for the next page. ${MONEY_NOTE}`,
			inputSchema: z.strictObject({
				from: isoDate.optional().describe('first date, YYYY-MM-DD'),
				to: isoDate.optional().describe('last date, YYYY-MM-DD'),
				accountId: z.string().optional(),
				categoryId: z.string().optional(),
				splitLines: z
					.literal(true)
					.optional()
					.describe('with categoryId: split Transactions that have a line in that Category'),
				uncategorized: z.literal(true).optional().describe('only Uncategorized Transactions'),
				approval: z.enum(['approved', 'unapproved']).optional(),
				search: z.string().optional().describe('words in Payee, memo, or Bank Text'),
				limit: z
					.number()
					.int()
					.min(1)
					.max(TRANSACTIONS_LIMIT)
					.optional()
					.describe('rows per page, default 50'),
				cursor: z.string().optional()
			}),
			annotations: readOnly
		},
		async (filters) => await readBudge('/agent/transactions', filters)
	);

	registerBudgetTools(server);
	registerProposalTools(server);

	return server;
}

export function serveAgentTools() {
	return agentToolServer().connect(new StdioServerTransport());
}
