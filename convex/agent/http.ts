import type { FunctionReference, PublicHttpAction } from 'convex/server';
import { Effect, Schema } from 'effect';

import { readPublicError } from '../../src/lib/shared/domain/errors';
import { internal } from '../_generated/api';
import { env, httpAction } from '../_generated/server';
import type { ManagedCategories } from './categories';
import type { Approval } from './functions';
import { assignmentKeyId, authenticatedFingerprint } from './key';
import { parseBudgetQuery, parseEmptyQuery, type Refusal } from './parsers';
import type { ApplyAnswer, RecentProposals, UndoAnswer } from './proposals';
import {
	accountsForAgent,
	assignedMoneyForAgent,
	budgetForAgent,
	categoriesForAgent,
	targetsForAgent,
	type TransactionsAnswer,
	transactionsForAgent
} from './wire';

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
	return json(accountsForAgent(await ctx.runQuery(internal.agent.functions.accounts, {})));
});

export const budgetRoute = agentRoute(async (ctx, query) => {
	const parsed = parseBudgetQuery(query);
	if ('refused' in parsed) return refuse(parsed);
	return json(budgetForAgent(await ctx.runQuery(internal.agent.functions.budget, parsed)));
});

export const categoriesRoute = agentRoute(async (ctx, query) => {
	const refusal = parseEmptyQuery(query);
	if (refusal !== null) return refuse(refusal);
	return json(categoriesForAgent(await ctx.runQuery(internal.agent.functions.categories, {})));
});

export const transactionsRoute = agentRoute(async (ctx, query) => {
	const page: TransactionsAnswer = await ctx.runQuery(internal.agent.functions.transactions, {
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
	internal.agent.functions.manageCategories,
	({ created, tree }: ManagedCategories) => ({ created, ...categoriesForAgent(tree) })
);

export const setTargetsRoute: PublicHttpAction = atomicWriteRoute(
	internal.agent.functions.setTargets,
	targetsForAgent
);

export const assignMoneyRoute: PublicHttpAction = agentPostRoute(async (ctx, body, fingerprint) => {
	const keyId = await assignmentKeyId(fingerprint);
	return await writeResponse(
		() => ctx.runMutation(internal.agent.functions.assignMoney, { body, keyId }),
		assignedMoneyForAgent
	);
});

export const approveTransactionsRoute: PublicHttpAction = atomicWriteRoute(
	internal.agent.functions.approveTransactions,
	(answer: Approval) => answer
);

export const applyProposalRoute = agentPostRoute(async (ctx, body) => {
	const answer: ApplyAnswer = await ctx.runMutation(internal.agent.functions.applyProposal, {
		body
	});
	if ('refused' in answer) return refuse(answer);
	return json(answer);
});

export const undoProposalRoute = agentPostRoute(async (ctx, body) => {
	const answer: UndoAnswer = await ctx.runMutation(internal.agent.functions.undoProposal, { body });
	if ('refused' in answer) return refuse(answer);
	return json(answer);
});

export const recentProposalsRoute = agentRoute(async (ctx, query) => {
	const refusal = parseEmptyQuery(query);
	if (refusal !== null) return refuse(refusal);
	const recent: RecentProposals = await ctx.runQuery(internal.agent.functions.recentProposals, {});
	return json(recent);
});
