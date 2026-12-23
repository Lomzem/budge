import { Effect, Layer, Option } from 'effect';

import { internal } from '../_generated/api';
import type { Id } from '../_generated/dataModel';
import { type ActionCtx, httpAction } from '../_generated/server';
import type { WebhookKeyClaim } from './functions';
import { PlaidClient } from './plaidClient';
import {
	KEY_LOOKUP_INTERVAL_MS,
	KeyLookupDeferred,
	lookUpKey,
	readWebhook,
	verifyWebhook,
	type Webhook,
	WebhookKeys
} from './plaidWebhook';
import { livePlaid } from './service';

export const webhook = httpAction(async (ctx, request) => {
	const body = new Uint8Array(await request.arrayBuffer());
	const webhook = readWebhook(body);
	if (webhook === null) return new Response(null, { status: 400 });
	const connectionId: Id<'bankConnections'> | null = await ctx.runQuery(
		internal.bank.functions.webhookTarget,
		{ itemId: webhook.itemId }
	);
	if (connectionId === null) return new Response(null, { status: 200 });
	const verified = await Effect.runPromise(
		verifyWebhook({
			body,
			token: request.headers.get('plaid-verification'),
			now: Date.now()
		}).pipe(
			Effect.catchTag('KeyLookupDeferred', () => Effect.succeed('deferred' as const)),
			Effect.provide(keptWebhookKeys(ctx, webhook.itemId))
		)
	);
	if (verified === 'deferred') {
		const retryAfter = String(KEY_LOOKUP_INTERVAL_MS / 1000);
		return new Response(null, { status: 429, headers: { 'retry-after': retryAfter } });
	}
	if (!verified) return new Response(null, { status: 401 });
	if (webhook.type === 'TRANSACTIONS' && webhook.code === 'SYNC_UPDATES_AVAILABLE') {
		await ctx.scheduler.runAfter(0, internal.bank.functions.sync, { connectionId });
	}
	if (webhook.type === 'ITEM') await actOnItemWebhook(ctx, connectionId, webhook);
	return new Response(null, { status: 200 });
});

async function actOnItemWebhook(
	ctx: Pick<ActionCtx, 'runMutation' | 'scheduler'>,
	connectionId: Id<'bankConnections'>,
	webhook: Webhook
) {
	if (webhook.code === 'NEW_ACCOUNTS_AVAILABLE') {
		await ctx.scheduler.runAfter(0, internal.bank.functions.discover, { connectionId });
		return;
	}
	await ctx.runMutation(internal.bank.functions.flagItem, {
		itemId: webhook.itemId,
		code: webhook.errorCode ?? webhook.code
	});
}

function keptWebhookKeys(
	ctx: Pick<ActionCtx, 'runMutation'>,
	itemId: string
): Layer.Layer<WebhookKeys> {
	return Layer.effect(
		WebhookKeys,
		Effect.map(PlaidClient, (plaid) => ({
			find: (kid: string) =>
				Effect.gen(function* () {
					const claim: WebhookKeyClaim = yield* Effect.promise(() =>
						ctx.runMutation(internal.bank.functions.claimWebhookKey, { kid, itemId })
					);
					if (claim.kind === 'kept') return Option.some(claim.key);
					if (claim.kind === 'limited') return yield* new KeyLookupDeferred();
					const key = yield* lookUpKey(plaid, kid);
					if (Option.isSome(key)) {
						yield* Effect.promise(() =>
							ctx.runMutation(internal.bank.functions.saveWebhookKey, { kid, key: key.value })
						);
					}
					return key;
				})
		}))
	).pipe(Layer.provide(livePlaid));
}
