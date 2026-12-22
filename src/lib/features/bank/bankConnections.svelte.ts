import type { FunctionReturnType } from 'convex/server';
import { useConvexClient, useQuery, type UseQueryReturn } from 'convex-svelte';
import { createContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

import { api } from '$convex/_generated/api';
import type { Id } from '$convex/_generated/dataModel';
import { attempt } from '$lib/shared/attempt';
import { errorLabel } from '$lib/shared/errorLabel';
import { labelOf } from './held';
import { openPlaidLink, type LinkExit } from './plaidLink';

export type BankConnection = FunctionReturnType<typeof api.bank.functions.list>[number];
export type HeldAccount = FunctionReturnType<typeof api.bank.functions.listHeldAccounts>[number];
export type Feed = BankConnection['feeds'][number];
export type SyncOutcome = FunctionReturnType<typeof api.bank.functions.syncNow>;

const MINUTE = 60_000;

export function needsALook(connection: BankConnection) {
	return (
		connection.status === 'needsAttention' ||
		connection.lastError !== null ||
		connection.overdue ||
		connection.consentEndsAt !== null
	);
}

export function feedNeedsYou(feed: Feed) {
	return !feed.startingBalanceConfirmed;
}

export function storedSyncErrorLabel({
	reason = 'sync_failed'
}: NonNullable<BankConnection['lastError']>) {
	return errorLabel({ reason }, 'Sync');
}

const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

export function connectionsForAccount(connections: BankConnection[], accountId: string) {
	return connections
		.flatMap((connection) => {
			const feeds = connection.feeds.filter((feed) => feed.accountId === accountId);
			return feeds.length ? [{ connection, feeds, attention: attentionOf(connection) }] : [];
		})
		.sort((a, b) => Number(a.attention === null) - Number(b.attention === null));
}

function attentionOf(connection: BankConnection): string | null {
	if (connection.status === 'needsAttention') return 'Reconnect needed';
	if (connection.lastError !== null) return 'Last sync failed';
	if (connection.consentEndsAt !== null) {
		return `Consent ends ${shortDay.format(connection.consentEndsAt)}`;
	}
	if (connection.overdue) return 'Missed its daily sync';
	return null;
}

export interface Report {
	text: string;
	detail?: string;
	failed: boolean;
}

const transactions = (count: number) =>
	count === 1 ? '1 Transaction' : `${String(count)} Transactions`;

function describeRun({
	added,
	matched,
	held,
	updated = 0,
	removed = 0,
	refresh,
	hasMore
}: Extract<SyncOutcome, { kind: 'synced' }>): Report {
	const parts: string[] = [];
	if (added > 0) parts.push(`${transactions(added)} added.`);
	if (updated || removed)
		parts.push(`Bank rows: ${String(updated)} updated, ${String(removed)} removed.`);
	if (!parts.length) parts.push('No Transactions added.');
	if (held > 0) parts.push(`${String(held)} ${held === 1 ? 'waits' : 'wait'} for setup below.`);
	if (hasMore) parts.push('More rows available. Sync again.');
	if (refresh === 'requested') parts.push('Bank refresh requested.');
	if (refresh === 'failed') parts.push('Bank refresh failed. Try Sync now again.');
	const report: Report = { text: parts.join(' '), failed: refresh === 'failed' };
	if (matched === 0) return report;
	const entered = matched === 1 ? 'a Transaction' : 'Transactions';
	return { ...report, detail: `${String(matched)} matched ${entered} you entered.` };
}

function linkFailure(exit: LinkExit): Report | null {
	if (exit === 'exit') return null;
	return {
		failed: true,
		text:
			exit === 'unavailable'
				? "Plaid Link didn't load. Try again."
				: "Plaid couldn't finish bank verification. Try again."
	};
}

export function describeSync(outcome: SyncOutcome): Report {
	if (outcome.kind === 'busy') return { text: 'A sync is already running.', failed: false };
	if (outcome.kind === 'noToken') {
		return { text: 'This Bank Connection has no bank login, so it never syncs.', failed: true };
	}
	return describeRun(outcome);
}

export function describeReconnect(outcome: SyncOutcome): Report {
	const synced = describeSync(outcome);
	return { ...synced, text: `Reconnected. ${synced.text}` };
}

export class BankConnections {
	now = $state(Date.now());
	readonly #client = useConvexClient();
	readonly #list: UseQueryReturn<typeof api.bank.functions.list>;
	readonly #held: UseQueryReturn<typeof api.bank.functions.listHeldAccounts>;
	readonly #service: UseQueryReturn<typeof api.bank.functions.service>;
	readonly all: BankConnection[] = $derived.by(() => this.#list.data ?? []);
	readonly held: HeldAccount[] = $derived.by(() => this.#held.data ?? []);
	readonly service = $derived.by(() => this.#service.data);
	readonly loaded = $derived.by(
		() =>
			this.#list.data !== undefined && this.#held.data !== undefined && this.service !== undefined
	);
	readonly failed = $derived.by(
		() =>
			this.#list.error !== undefined ||
			this.#held.error !== undefined ||
			this.#service.error !== undefined
	);
	readonly needingAttention = $derived(
		this.all.filter((connection) => connection.status === 'needsAttention')
	);
	readonly needingYou = $derived(
		this.held.length +
			this.all.filter(needsALook).length +
			this.all.flatMap((connection) => connection.feeds).filter(feedNeedsYou).length
	);
	readonly broken = $derived(
		this.all.some(
			(connection) => connection.status === 'needsAttention' || connection.lastError !== null
		)
	);
	linking = $state<Id<'bankConnections'> | 'connecting' | null>(null);
	readonly syncing = new SvelteSet<Id<'bankConnections'>>();

	constructor(enabled: () => boolean) {
		this.#list = useQuery(
			api.bank.functions.list,
			() => (enabled() ? { now: Math.floor(this.now / MINUTE) * MINUTE } : 'skip'),
			{ keepPreviousData: true }
		);
		this.#held = useQuery(api.bank.functions.listHeldAccounts, () => (enabled() ? {} : 'skip'));
		this.#service = useQuery(api.bank.functions.service, () => (enabled() ? {} : 'skip'));
	}

	mount(): () => void {
		const timer = setInterval(() => {
			this.tick();
		}, MINUTE);
		return () => {
			clearInterval(timer);
		};
	}

	tick() {
		this.now = Date.now();
	}

	heldFrom(connectionId: Id<'bankConnections'>) {
		return this.held.filter((account) => account.connectionId === connectionId);
	}

	async connect(): Promise<string | null> {
		this.linking = 'connecting';
		const connected = await attempt(async () => {
			const { linkToken } = await this.#client.action(api.bank.functions.connect, {});
			const linked = await openPlaidLink(linkToken);
			if (typeof linked === 'string') return linked;
			await this.#client.action(api.bank.functions.finishConnect, {
				publicToken: linked.publicToken,
				...(linked.institutionName === undefined ? {} : { institutionName: linked.institutionName })
			});
			return { name: linked.institutionName ?? 'your bank' };
		});
		this.linking = null;
		this.tick();
		if (!connected.ok) {
			return errorLabel(connected.error, 'Connect');
		}
		if (typeof connected.value === 'string') return linkFailure(connected.value)?.text ?? null;
		return `Connected ${connected.value.name}. Choose where each bank Account's rows go.`;
	}

	async reconnect(connectionId: Id<'bankConnections'>): Promise<Report | null> {
		this.linking = connectionId;
		const reconnected = await attempt(async () => {
			const { linkToken } = await this.#client.action(api.bank.functions.reconnect, {
				connectionId
			});
			const linked = await openPlaidLink(linkToken);
			if (typeof linked === 'string') return linked;
			return await this.#client.action(api.bank.functions.syncAfterReconnect, { connectionId });
		});
		this.linking = null;
		this.tick();
		if (!reconnected.ok) {
			return {
				text: errorLabel(reconnected.error, 'Reconnect'),
				failed: true
			};
		}
		const outcome = reconnected.value;
		if (typeof outcome === 'string') return linkFailure(outcome);
		return describeReconnect(outcome);
	}

	async remove(connectionId: Id<'bankConnections'>): Promise<Report> {
		const removed = await attempt(() =>
			this.#client.action(api.bank.functions.remove, { connectionId })
		);
		return removed.ok
			? { text: 'Removed. Its Transactions stay in your Accounts.', failed: false }
			: {
					text: errorLabel(removed.error, 'Remove'),
					failed: true
				};
	}

	async stopSyncing(feed: Feed): Promise<Report> {
		const { connectionAccountId } = feed;
		const stopped = await attempt(() =>
			this.#client.mutation(api.bank.functions.stopSyncing, { connectionAccountId })
		);
		return stopped.ok
			? {
					text: `Stopped syncing ${labelOf({ name: feed.bankName, mask: feed.mask })}. Its Transactions stay in ${feed.name}.`,
					failed: false
				}
			: {
					text: errorLabel(stopped.error, 'Stop syncing'),
					failed: true
				};
	}

	async restore(connectionAccountId: Id<'connectionAccounts'>): Promise<Report> {
		const restored = await attempt(() =>
			this.#client.mutation(api.bank.functions.restoreIgnoredAccount, { connectionAccountId })
		);
		return restored.ok
			? {
					text: 'Brought back. Set it up to choose where its new transactions go.',
					failed: false
				}
			: {
					text: errorLabel(restored.error, 'Bring back'),
					failed: true
				};
	}

	async sync(connectionId: Id<'bankConnections'>): Promise<Report> {
		this.syncing.add(connectionId);
		const synced = await attempt(() =>
			this.#client.action(api.bank.functions.syncNow, { connectionId })
		);
		this.syncing.delete(connectionId);
		this.tick();
		return synced.ok
			? describeSync(synced.value)
			: { text: errorLabel(synced.error, 'Sync'), failed: true };
	}
}

export const [getBankConnections, setBankConnections] = createContext<BankConnections>();
