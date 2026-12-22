import { Layer } from 'effect';

import type { PublicError } from '../../src/lib/shared/domain/errors';
import { type ActionCtx, env } from '../_generated/server';
import { publicError } from '../shared/errors';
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
	message: "Bank sync isn't set up on this server."
} as const satisfies PublicError;

export function requireBankSync() {
	if (!bankSyncService().available)
		throw publicError(syncUnavailable.code, syncUnavailable.message);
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
	message: 'Reconnect this bank first.'
} as const satisfies PublicError;

export function toPublicError(error: SyncError): PublicError {
	if (failureOf(error).status === 'needsAttention') return needsLogin;
	if (!bankSyncService().available) return syncUnavailable;
	return { code: 'BANK_UNAVAILABLE', message: "Couldn't reach the bank; try again later." };
}
