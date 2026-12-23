import { Cause, Effect, Exit, Layer, Option } from 'effect';

import { type ActionCtx, env } from '../_generated/server';
import { publicError, type Refusal } from '../shared/errors';
import { PlaidClient } from './plaidClient';
import { type SyncError, SyncStore } from './sync';
import { failureOf } from './syncFailure';
import { TokenCipher } from './tokenCipher';

export function plaidWebhookUrl() {
	return `${env.CONVEX_SITE_URL}/plaid/webhook`;
}

export function bankSyncService() {
	return {
		available:
			env.PLAID_CLIENT_ID !== undefined &&
			env.PLAID_SECRET !== undefined &&
			env.BUDGE_TOKEN_KEY !== undefined,
		environment: plaidEnvironment()
	};
}

function plaidEnvironment() {
	return env.BUDGE_PRODUCTION === undefined ? ('sandbox' as const) : ('production' as const);
}

export const syncUnavailable = {
	code: 'BANK_SYNC_UNAVAILABLE',
	reason: 'plaid_unconfigured',
	message: "Bank sync isn't set up on this server."
} as const satisfies Refusal;

export function requireBankSync() {
	if (!bankSyncService().available) throw publicError(syncUnavailable);
}

export const livePlaid = Layer.suspend(() =>
	PlaidClient.layerLive({
		clientId: env.PLAID_CLIENT_ID,
		secret: env.PLAID_SECRET,
		environment: plaidEnvironment()
	})
);

export function liveLayer(ctx: ActionCtx) {
	return Layer.mergeAll(livePlaid, TokenCipher.layer(env.BUDGE_TOKEN_KEY), SyncStore.layer(ctx));
}

export const needsLogin = {
	code: 'BANK_CONNECTION_NEEDS_LOGIN',
	reason: 'plaid_reconnect_required',
	message: 'Reconnect this bank first.'
} as const satisfies Refusal;

export function toRefusal(error: SyncError): Refusal {
	if (failureOf(error).status === 'needsAttention') return needsLogin;
	if (!bankSyncService().available) return syncUnavailable;
	return {
		code: 'BANK_UNAVAILABLE',
		reason: 'bank_unavailable',
		message: "Couldn't reach the bank; try again later."
	};
}

export async function runEffect<A, E>(
	program: Effect.Effect<A, E>,
	toRefusal: (error: E) => Refusal
): Promise<A> {
	const exit = await Effect.runPromiseExit(program);
	if (Exit.isSuccess(exit)) return exit.value;
	const failure = Cause.findErrorOption(exit.cause);
	if (Option.isNone(failure)) {
		return Effect.runPromise(Effect.failCause(exit.cause));
	}
	throw publicError(toRefusal(failure.value));
}
