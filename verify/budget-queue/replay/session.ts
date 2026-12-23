import { convexToJson, ConvexError, type Value } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { closeConvex } from 'convex-svelte';
import { flushSync } from 'svelte';
import { vi } from 'vitest';

import { startBudget } from '../../../convex/test.helper';
import { openHeadless } from './headless-page';

type Json = ReturnType<typeof convexToJson>;
type Backend = Awaited<ReturnType<typeof startBudget>>;

interface QuerySetChange {
	readonly type: 'ModifyQuerySet';
	readonly newVersion: number;
	readonly modifications: readonly {
		readonly type: 'Add' | 'Remove';
		readonly queryId: number;
		readonly udfPath: string;
		readonly args: Json[];
	}[];
}

interface MutationRequest {
	readonly type: 'Mutation';
	readonly requestId: number;
	readonly udfPath: string;
	readonly args: Json[];
}

interface Version {
	readonly querySet: number;
	readonly ts: number;
}

function encodeTs(ts: number) {
	const bytes = Buffer.alloc(8);
	bytes.writeBigUInt64LE(BigInt(ts));
	return bytes.toString('base64');
}

export class ScriptedSocket extends EventTarget {
	static current: ScriptedSocket | undefined;
	readonly mutations: MutationRequest[] = [];
	readonly querySets: QuerySetChange[] = [];
	readyState = 0;
	onopen: (() => void) | undefined;
	onmessage: ((event: { data: string }) => void) | undefined;
	onerror: (() => void) | undefined;
	onclose: (() => void) | undefined;

	constructor() {
		super();
		ScriptedSocket.current = this;
		setTimeout(() => {
			this.readyState = 1;
			this.onopen?.();
		}, 0);
	}

	send(data: string) {
		const message = JSON.parse(data) as QuerySetChange | MutationRequest | { type: 'Connect' };
		if (message.type === 'Mutation') this.mutations.push(message);
		if (message.type === 'ModifyQuerySet') this.querySets.push(message);
	}

	close() {
		this.readyState = 3;
		this.onclose?.();
	}

	deliver(message: unknown) {
		this.onmessage?.({ data: JSON.stringify(message) });
	}
}

export async function startSession(backend: Backend, month: string) {
	vi.stubGlobal('window', new EventTarget());
	vi.stubGlobal('document', new EventTarget());
	const { budget, close: stop } = openHeadless(
		month,
		ScriptedSocket as unknown as typeof WebSocket
	);
	flushSync();
	const socket = () => {
		const { current } = ScriptedSocket;
		if (current === undefined) throw new Error('The Convex client opened no socket.');
		return current;
	};
	const queries = new Map<number, { udfPath: string; args: Json[] }>();
	let version: Version = { querySet: 0, ts: 0 };
	let committed = 1;

	const settle = async () => {
		for (let turn = 0; turn < 5; turn++) {
			flushSync();
			await vi.advanceTimersByTimeAsync(0);
		}
		flushSync();
	};

	const nextMutation = () => {
		const request = socket().mutations.shift();
		if (request === undefined) throw new Error('No mutation is waiting on the server.');
		return request;
	};

	const respond = async (requestId: number, response: Record<string, unknown>) => {
		socket().deliver({ type: 'MutationResponse', requestId, logLines: [], ...response });
		await settle();
	};

	const answerMutation = async (): Promise<'commit' | 'conflict'> => {
		const { requestId, udfPath, args } = nextMutation();
		const answer = await backend.owner
			.mutation(makeFunctionReference<'mutation'>(udfPath), args[0] as Record<string, Value>)
			.then(
				(value: Value) => ({ value }),
				(thrown: unknown) => ({ thrown })
			);
		if ('value' in answer) {
			committed += 1;
			const result = convexToJson(answer.value);
			await respond(requestId, { success: true, result, ts: encodeTs(committed) });
			return 'commit';
		}
		if (!(answer.thrown instanceof ConvexError)) throw answer.thrown;
		await respond(requestId, {
			success: false,
			result: answer.thrown.message,
			errorData: convexToJson(answer.thrown.data as Value)
		});
		return 'conflict';
	};

	const rejectMutation = async () => {
		await respond(nextMutation().requestId, { success: false, result: 'Server Error' });
	};

	const changesAnswering = (subscriptions: number) => {
		const removed = new Set(
			socket()
				.querySets.flatMap((change) => change.modifications)
				.filter((item) => item.type === 'Remove')
				.map((item) => item.queryId)
		);
		let answered = 0;
		return (
			socket().querySets.findIndex((change) => {
				for (const item of change.modifications) {
					if (item.type === 'Add' && !removed.has(item.queryId)) answered += 1;
				}
				return subscriptions > 0 && answered >= subscriptions;
			}) + 1
		);
	};

	const sendTransition = async (subscriptions: number, failNewest = false) => {
		const start = version;
		let newest: number | undefined;
		for (const change of socket().querySets.splice(0, changesAnswering(subscriptions))) {
			version = { ...version, querySet: change.newVersion };
			for (const item of change.modifications) {
				if (item.type === 'Remove') {
					queries.delete(item.queryId);
					continue;
				}
				queries.set(item.queryId, item);
				newest = item.queryId;
			}
		}
		version = { ...version, ts: committed };
		const modifications = await Promise.all(
			[...queries].map(async ([queryId, { udfPath, args }]) => {
				const common = { queryId, logLines: [], journal: null };
				if (failNewest && queryId === newest) {
					queries.delete(queryId);
					return { ...common, type: 'QueryFailed', errorMessage: 'Server Error' };
				}
				const value = (await backend.owner.query(
					makeFunctionReference<'query'>(udfPath),
					args[0] as Record<string, Value>
				)) as Value;
				return { ...common, type: 'QueryUpdated', value: convexToJson(value) };
			})
		);
		socket().deliver({
			type: 'Transition',
			startVersion: { querySet: start.querySet, ts: encodeTs(start.ts), identity: 0 },
			endVersion: { querySet: version.querySet, ts: encodeTs(version.ts), identity: 0 },
			modifications
		});
		await settle();
	};

	await settle();
	return {
		budget,
		settle,
		answerMutation,
		rejectMutation,
		sendTransition,
		waitingMutations: () => socket().mutations.length,
		countOutsideWrite: () => {
			committed += 1;
		},
		closePage: async () => {
			stop();
			await settle();
		},
		end: () => {
			stop();
			void closeConvex();
			vi.unstubAllGlobals();
		}
	};
}
