import {
	paginationResultValidator,
	type FunctionReference,
	type PublicHttpAction
} from 'convex/server';
import { v, type Infer } from 'convex/values';
import { Effect, Schema } from 'effect';

import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { env, httpAction, internalQuery, type QueryCtx } from './_generated/server';
import { accountRows, readAccounts } from './accounts';
import type { Approval } from './agentApprovals';
import type { ManagedCategories } from './agentCategories';
import type { ApplyAnswer, RecentProposals, UndoAnswer } from './agentProposals';
import { budgetMonth } from './budget';
import { assignmentKeyId, authenticatedFingerprint } from './lib/agentKey';
import { readBudget } from './lib/budget';
import { categoryTree, readCategoryTree, readReadyToAssign } from './lib/categories';
import {
	parseEmptyQuery,
	parseBudgetQuery,
	parseTransactionsQuery,
	type Refusal
} from './lib/agentQuery';
import {
	accountsForAgent,
	assignedMoneyForAgent,
	budgetForAgent,
	categoriesForAgent,
	targetsForAgent,
	transactionsForAgent
} from './lib/agentWire';
import { transactionRevisionOf } from './lib/transactions';
import { readPublicError } from '../src/lib/shared/domain/errors';
import { readTransactions, transactionRow } from './transactions';

export const accounts = internalQuery({
	args: {},
	returns: accountRows,
	handler: async (ctx) => await readAccounts(ctx)
});

const agentBudgetMonth = v.object({
	...budgetMonth.fields,
	readyToAssignId: v.union(v.id('categories'), v.null())
});

export const budget = internalQuery({
	args: { month: v.string(), today: v.string() },
	returns: agentBudgetMonth,
	handler: async (ctx, args) => ({
		...(await readBudget(ctx, args.month, args.today)),
		readyToAssignId: (await readReadyToAssign(ctx))?._id ?? null
	})
});

export const categories = internalQuery({
	args: {},
	returns: categoryTree,
	handler: async (ctx) => await readCategoryTree(ctx)
});

async function existingId<Table extends 'accounts' | 'categories'>(
	ctx: QueryCtx,
	table: Table,
	text: string | undefined
): Promise<Id<Table> | undefined | null> {
	if (text === undefined) return undefined;
	const id = ctx.db.normalizeId(table, text);
	if (id === null) return null;
	return (await ctx.db.get(table, id)) === null ? null : id;
}

export const agentTransactionPage = paginationResultValidator(
	v.object({ ...transactionRow.fields, revision: v.string() })
);

const transactionsAnswer = v.union(v.object({ refused: v.string() }), agentTransactionPage);

type TransactionsAnswer = Infer<typeof transactionsAnswer>;

export const transactions = internalQuery({
	args: { parameters: v.string() },
	returns: transactionsAnswer,
	handler: async (ctx, { parameters }): Promise<TransactionsAnswer> => {
		const parsed = parseTransactionsQuery(new URLSearchParams(parameters));
		if ('refused' in parsed) return parsed;
		const { accountId, categoryId, ...filters } = parsed;
		const account = await existingId(ctx, 'accounts', accountId);
		if (account === null) return { refused: 'No Account has that accountId.' };
		const category = await existingId(ctx, 'categories', categoryId);
		if (category === null) return { refused: 'No Category has that categoryId.' };
		const page = await readTransactions(ctx, {
			...filters,
			accountId: account,
			categoryId: category
		});
		return {
			...page,
			page: await Promise.all(
				page.page.map(async (row) => {
					const transaction = await ctx.db.get('transactions', row._id);
					const revision =
						transaction === null ? '' : await transactionRevisionOf(ctx, transaction);
					return { ...row, revision };
				})
			)
		};
	}
});

function json(body: unknown) {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});
}

function refuse({ refused }: Refusal) {
	return new Response(refused, { status: 400, headers: { 'content-type': 'text/plain' } });
}

const BODY_BYTE_LIMIT = 64 * 1024;

const tooLarge = () =>
	new Response(`The request body is larger than ${String(BODY_BYTE_LIMIT / 1024)} KiB.`, {
		status: 413,
		headers: { 'content-type': 'text/plain' }
	});

async function boundedText(request: Request) {
	const reader = request.body?.getReader();
	if (reader === undefined) return '';
	const decoder = new TextDecoder();
	let text = '';
	let size = 0;
	for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
		size += chunk.value.byteLength;
		if (size > BODY_BYTE_LIMIT) {
			await reader.cancel();
			return null;
		}
		text += decoder.decode(chunk.value, { stream: true });
	}
	return text + decoder.decode();
}

type HttpCtx = Parameters<Parameters<typeof httpAction>[0]>[0];

function withAgentKey(
	answer: (ctx: HttpCtx, request: Request, fingerprint: string) => Promise<Response>
) {
	return httpAction(async (ctx, request) => {
		const fingerprint = await authenticatedFingerprint(
			request.headers.get('authorization'),
			env.BUDGE_AGENT_KEY_SHA256
		);
		if (fingerprint === null) return new Response(null, { status: 401 });
		return await answer(ctx, request, fingerprint);
	});
}

function agentRoute(answer: (ctx: HttpCtx, query: URLSearchParams) => Promise<Response>) {
	return withAgentKey(async (ctx, request) => await answer(ctx, new URL(request.url).searchParams));
}

function agentPostRoute(
	answer: (ctx: HttpCtx, body: string, fingerprint: string) => Promise<Response>
) {
	return withAgentKey(async (ctx, request, fingerprint) => {
		const body = await boundedText(request);
		if (body === null) return tooLarge();
		return await answer(ctx, body, fingerprint);
	});
}

export const accountsRoute = agentRoute(async (ctx, query) => {
	const refusal = parseEmptyQuery(query);
	if (refusal !== null) return refuse(refusal);
	return json(accountsForAgent(await ctx.runQuery(internal.agent.accounts, {})));
});

export const budgetRoute = agentRoute(async (ctx, query) => {
	const parsed = parseBudgetQuery(query);
	if ('refused' in parsed) return refuse(parsed);
	return json(budgetForAgent(await ctx.runQuery(internal.agent.budget, parsed)));
});

export const categoriesRoute = agentRoute(async (ctx, query) => {
	const refusal = parseEmptyQuery(query);
	if (refusal !== null) return refuse(refusal);
	return json(categoriesForAgent(await ctx.runQuery(internal.agent.categories, {})));
});

export const transactionsRoute = agentRoute(async (ctx, query) => {
	const page: TransactionsAnswer = await ctx.runQuery(internal.agent.transactions, {
		parameters: query.toString()
	});
	if ('refused' in page) return refuse(page);
	return json(transactionsForAgent(page));
});

type AgentWrite<Answer> = FunctionReference<'mutation', 'internal', { body: string }, Answer>;

class AgentWriteRefused extends Schema.TaggedError<
	AgentWriteRefused,
	{ readonly brand: unique symbol }
>()('AgentWriteRefused', { refused: Schema.String }) {}

class AgentWriteFailed extends Schema.TaggedError<
	AgentWriteFailed,
	{ readonly brand: unique symbol }
>()('AgentWriteFailed', { cause: Schema.Unknown }) {}

function writeFailure(error: unknown): AgentWriteRefused | AgentWriteFailed {
	const refusal = readPublicError(error);
	if (refusal === undefined) return new AgentWriteFailed({ cause: error });
	return new AgentWriteRefused({ refused: refusal.message ?? refusal.code });
}

function writeResponse<Answer>(write: () => Promise<Answer>, wire: (answer: Answer) => unknown) {
	return Effect.runPromise(
		Effect.tryPromise({
			try: write,
			catch: writeFailure
		}).pipe(
			Effect.map((answer) => json(wire(answer))),
			Effect.catchTag('AgentWriteRefused', (refusal) => Effect.succeed(refuse(refusal)))
		)
	);
}

function atomicWriteRoute<Answer>(write: AgentWrite<Answer>, wire: (answer: Answer) => unknown) {
	return agentPostRoute((ctx, body) => writeResponse(() => ctx.runMutation(write, { body }), wire));
}

export const manageCategoriesRoute: PublicHttpAction = atomicWriteRoute(
	internal.agentCategories.manage,
	({ created, tree }: ManagedCategories) => ({ created, ...categoriesForAgent(tree) })
);

export const setTargetsRoute: PublicHttpAction = atomicWriteRoute(
	internal.agentTargets.set,
	targetsForAgent
);

export const assignMoneyRoute: PublicHttpAction = agentPostRoute(async (ctx, body, fingerprint) => {
	const keyId = await assignmentKeyId(fingerprint);
	return await writeResponse(
		() => ctx.runMutation(internal.agentBudget.assign, { body, keyId }),
		assignedMoneyForAgent
	);
});

export const approveTransactionsRoute: PublicHttpAction = atomicWriteRoute(
	internal.agentApprovals.set,
	(answer: Approval) => answer
);

export const applyProposalRoute = agentPostRoute(async (ctx, body) => {
	const answer: ApplyAnswer = await ctx.runMutation(internal.agentProposals.apply, { body });
	if ('refused' in answer) return refuse(answer);
	return json(answer);
});

export const undoProposalRoute = agentPostRoute(async (ctx, body) => {
	const answer: UndoAnswer = await ctx.runMutation(internal.agentProposals.undo, { body });
	if ('refused' in answer) return refuse(answer);
	return json(answer);
});

export const recentProposalsRoute = agentRoute(async (ctx, query) => {
	const refusal = parseEmptyQuery(query);
	if (refusal !== null) return refuse(refusal);
	const recent: RecentProposals = await ctx.runQuery(internal.agentProposals.recent, {});
	return json(recent);
});
