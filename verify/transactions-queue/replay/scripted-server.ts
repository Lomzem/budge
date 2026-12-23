import { convexToJson, type Value } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { flushSync } from 'svelte';
import { vi } from 'vitest';

import type { newBackend } from '../../../convex/test.helper';
import { ScriptedSocket } from '../../budget-queue/replay/session';

type Json = ReturnType<typeof convexToJson>;
type Asked = 'view' | 'more' | 'lookup';

interface Query {
	readonly udfPath: string;
	readonly args: Record<string, Json>;
	answered: boolean;
}

interface Response {
	readonly requestId: number;
	readonly success: boolean;
	readonly result: Json;
	readonly ts?: string;
}

const TURNS = 6;

function encodeTs(ts: number) {
	const bytes = Buffer.alloc(8);
	bytes.writeBigUInt64LE(BigInt(ts));
	return bytes.toString('base64');
}

function askedBy({ udfPath, args }: Query): Asked | undefined {
	const [, name] = udfPath.split(':');
	if (name === 'transferCandidates') return 'lookup';
	if (name !== 'list' || !udfPath.startsWith('transactions')) return undefined;
	return args.uncategorized === true ? 'more' : 'view';
}

export async function settle() {
	for (let turn = 0; turn < TURNS; turn++) {
		flushSync();
		await vi.advanceTimersByTimeAsync(0);
	}
	flushSync();
}

export class ScriptedServer {
	readonly #owner: ReturnType<typeof newBackend>['owner'];
	readonly #queries = new Map<number, Query>();
	readonly #unheard: Response[] = [];
	#version = { querySet: 0, ts: 0 };
	#committed = 1;

	constructor(owner: ReturnType<typeof newBackend>['owner']) {
		this.#owner = owner;
	}

	get #socket() {
		const { current } = ScriptedSocket;
		if (current === undefined) throw new Error('The Convex client opened no socket.');
		return current;
	}

	get waitingMutations() {
		return this.#socket.mutations.length;
	}

	#readQuerySets() {
		let { querySet } = this.#version;
		for (const { newVersion, modifications } of this.#socket.querySets.splice(0)) {
			querySet = newVersion;
			for (const { type, queryId, udfPath, args } of modifications) {
				if (type === 'Remove') this.#queries.delete(queryId);
				else {
					const [first] = args as Record<string, Json>[];
					this.#queries.set(queryId, { udfPath, args: first ?? {}, answered: false });
				}
			}
		}
		return querySet;
	}

	#open() {
		return [...this.#queries].filter(([, query]) => !query.answered && askedBy(query));
	}

	asked(): (Asked | undefined)[] {
		this.#readQuerySets();
		return this.#open().map(([, query]) => askedBy(query));
	}

	async #send(answers: (query: Query, id: number) => boolean, ts: number) {
		const start = this.#version;
		const querySet = this.#readQuerySets();
		this.#version = { querySet, ts };
		const chosen = [...this.#queries].filter(([id, query]) => answers(query, id));
		const modifications = await Promise.all(
			chosen.map(async ([queryId, query]) => {
				query.answered = true;
				const value = (await this.#owner.query(
					makeFunctionReference<'query'>(query.udfPath),
					query.args as Record<string, Value>
				)) as Value;
				return {
					queryId,
					logLines: [],
					journal: null,
					type: 'QueryUpdated',
					value: convexToJson(value)
				};
			})
		);
		this.#socket.deliver({
			type: 'Transition',
			startVersion: { querySet: start.querySet, ts: encodeTs(start.ts), identity: 0 },
			endVersion: { querySet, ts: encodeTs(ts), identity: 0 },
			modifications
		});
		await settle();
	}

	async transition(count: number, listHasTwoParts: boolean) {
		this.#readQuerySets();
		const chosen = new Map(this.#open().slice(0, count));
		const view = [...chosen].find(([, query]) => askedBy(query) === 'view')?.[0];
		if (view !== undefined && listHasTwoParts) {
			await this.#send((_, id) => id === view, this.#version.ts);
			this.#readQuerySets();
			for (const [id, query] of this.#open()) {
				if (askedBy(query) === 'view') chosen.set(id, query);
			}
		}
		await this.#send(
			(query, id) => query.answered || chosen.has(id) || askedBy(query) === undefined,
			this.#committed
		);
	}

	#nextMutation() {
		const request = this.#socket.mutations.shift();
		if (request === undefined) throw new Error('No mutation is waiting on the server.');
		return request;
	}

	async #respond(response: Response) {
		this.#socket.deliver({ type: 'MutationResponse', logLines: [], ...response });
		await settle();
	}

	#run({
		udfPath,
		args
	}: Pick<ScriptedSocket['mutations'][number], 'udfPath' | 'args'>): Promise<Value> {
		return this.#owner.mutation(
			makeFunctionReference<'mutation', Record<string, Value>, Value>(udfPath),
			args[0] as Record<string, Value>
		);
	}

	async commit(late: boolean) {
		const { requestId, ...call } = this.#nextMutation();
		const value = await this.#run(call);
		this.#committed += 1;
		this.#unheard.push({
			requestId,
			success: true,
			result: convexToJson(value),
			ts: encodeTs(this.#committed)
		});
		if (!late) await this.hear();
		return value;
	}

	async hear() {
		const response = this.#unheard.shift();
		if (response === undefined) throw new Error('Every answer has arrived.');
		await this.#respond(response);
	}

	async reject() {
		const { requestId, ...call } = this.#nextMutation();
		const accepted = await this.#run(call).then(
			() => true,
			() => false
		);
		if (accepted) throw new Error(`The server accepts ${call.udfPath}.`);
		await this.#respond({ requestId, success: false, result: 'Server Error' });
	}

	async refuse() {
		const { requestId } = this.#nextMutation();
		await this.#respond({ requestId, success: false, result: 'Server Error' });
	}
}
