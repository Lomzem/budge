import type { Page, WebSocketRoute } from '@playwright/test';

type Frame = string | Buffer;

function parse(frame: Frame): { type?: unknown; udfPath?: unknown; requestId?: unknown } {
	if (typeof frame !== 'string') return {};
	const message: unknown = JSON.parse(frame);
	return typeof message === 'object' && message !== null ? message : {};
}

export async function holdResponseTo(page: Page, udfPath: string) {
	const requestIds: unknown[] = [];
	const callOf = (frame: Frame) => {
		const message = parse(frame);
		const response = message.type === 'MutationResponse' || message.type === 'ActionResponse';
		return response ? requestIds.indexOf(message.requestId) : -1;
	};
	const queued: Frame[] = [];
	let browser: WebSocketRoute | undefined;
	let released = false;
	const { promise: held, resolve: markHeld } = Promise.withResolvers<undefined>();

	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		browser = socket;
		const server = socket.connectToServer();
		socket.onMessage((frame) => {
			const message = parse(frame);
			if (
				(message.type === 'Mutation' || message.type === 'Action') &&
				message.udfPath === udfPath
			) {
				requestIds.push(message.requestId);
			}
			server.send(frame);
		});
		server.onMessage((frame) => {
			const heldResponse = !released && callOf(frame) !== -1;
			if (heldResponse) markHeld(undefined);
			if (heldResponse || queued.length > 0) queued.push(frame);
			else socket.send(frame);
		});
	});

	return {
		held,
		releaseEarliest(): number {
			const through = queued.findIndex((frame) => callOf(frame) !== -1);
			const frame = queued[through];
			if (frame === undefined) throw new Error(`No ${udfPath} response is held`);
			for (const sent of queued.splice(0, through + 1)) browser?.send(sent);
			return callOf(frame);
		},
		landEarliest(): number {
			const responses = queued.flatMap((frame, index) => (callOf(frame) === -1 ? [] : [index]));
			const [earliest, next] = responses;
			const frame = earliest === undefined ? undefined : queued[earliest];
			if (frame === undefined) throw new Error(`No ${udfPath} response is held`);
			for (const sent of queued.splice(0, next ?? queued.length)) browser?.send(sent);
			return callOf(frame);
		},
		release() {
			released = true;
			for (const frame of queued.splice(0)) browser?.send(frame);
		}
	};
}

export async function holdRequestsTo(page: Page, ...udfPaths: string[]) {
	const queued = new Map(udfPaths.map((path) => [path, [] as Frame[]]));
	const released = new Set<string>();
	const waiters = new Map(udfPaths.map((path) => [path, Promise.withResolvers<undefined>()]));
	let upstream: { send(frame: Frame): void } | undefined;

	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		const server = socket.connectToServer();
		upstream = server;
		socket.onMessage((frame) => {
			const message = parse(frame);
			const path = typeof message.udfPath === 'string' ? message.udfPath : '';
			const bucket =
				message.type === 'Mutation' || message.type === 'Action' ? queued.get(path) : undefined;
			if (bucket !== undefined && !released.has(path)) {
				bucket.push(frame);
				waiters.get(path)?.resolve(undefined);
				return;
			}
			server.send(frame);
		});
		server.onMessage((frame) => {
			socket.send(frame);
		});
	});

	return {
		held(udfPath: string) {
			const waiter = waiters.get(udfPath);
			if (waiter === undefined) throw new Error(`Not holding ${udfPath}`);
			return waiter.promise;
		},
		release(udfPath: string) {
			released.add(udfPath);
			for (const frame of queued.get(udfPath)?.splice(0) ?? []) upstream?.send(frame);
		}
	};
}

export async function holdRequestTo(page: Page, udfPath: string) {
	const held = await holdRequestsTo(page, udfPath);
	return {
		held: held.held(udfPath),
		release() {
			held.release(udfPath);
		}
	};
}

export async function answerInsteadOfServer(page: Page, ...udfPaths: string[]) {
	const asked = new Map(udfPaths.map((udfPath) => [udfPath, [] as unknown[]]));
	const arrived = new Map<string, () => void>();
	let browser: WebSocketRoute | undefined;

	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		browser = socket;
		const server = socket.connectToServer();
		socket.onMessage((frame) => {
			const message = parse(frame);
			const udfPath = typeof message.udfPath === 'string' ? message.udfPath : '';
			const waiting = message.type === 'Action' ? asked.get(udfPath) : undefined;
			if (waiting === undefined) {
				server.send(frame);
				return;
			}
			waiting.push(message.requestId);
			arrived.get(udfPath)?.();
		});
		server.onMessage((frame) => {
			socket.send(frame);
		});
	});

	const waitingFor = (udfPath: string) => {
		const waiting = asked.get(udfPath);
		if (waiting === undefined) throw new Error(`${udfPath} is not answered here`);
		return waiting;
	};
	const called = async (udfPath: string) => {
		const waiting = waitingFor(udfPath);
		while (waiting.length === 0) {
			const { promise, resolve } = Promise.withResolvers<undefined>();
			arrived.set(udfPath, () => {
				resolve(undefined);
			});
			await promise;
		}
		return waiting;
	};
	const respond = async (udfPath: string, response: object) => {
		const requestId = (await called(udfPath)).shift();
		browser?.send(JSON.stringify({ type: 'ActionResponse', requestId, logLines: [], ...response }));
	};

	return {
		async called(udfPath: string) {
			await called(udfPath);
		},
		async answer(udfPath: string, result: unknown) {
			await respond(udfPath, { success: true, result });
		},
		async refuse(udfPath: string, error: { code: string; reason?: string; message: string }) {
			await respond(udfPath, { success: false, result: error.message, errorData: error });
		}
	};
}

export async function failFirstCallTo(page: Page, ...udfPaths: string[]) {
	const calls = new Map<
		string,
		{
			requestId: unknown;
			frame: Frame | undefined;
			count: number;
		} & PromiseWithResolvers<undefined>
	>(
		udfPaths.map((udfPath) => [
			udfPath,
			{ requestId: undefined, frame: undefined, count: 0, ...Promise.withResolvers<undefined>() }
		])
	);
	let browser: WebSocketRoute | undefined;
	let upstream: { send(frame: Frame): void } | undefined;

	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		browser = socket;
		const server = socket.connectToServer();
		upstream = server;
		socket.onMessage((frame) => {
			const message = parse(frame);
			const call =
				message.type === 'Mutation' && typeof message.udfPath === 'string'
					? calls.get(message.udfPath)
					: undefined;
			if (call !== undefined) {
				call.count += 1;
				if (call.requestId === undefined) {
					call.requestId = message.requestId;
					call.frame = frame;
					call.resolve(undefined);
					return;
				}
			}
			server.send(frame);
		});
		server.onMessage((frame) => {
			socket.send(frame);
		});
	});

	const callTo = (udfPath: string) => {
		const call = calls.get(udfPath);
		if (call === undefined) throw new Error(`${udfPath} is not failed here`);
		return call;
	};
	return {
		async called(udfPath: string) {
			await callTo(udfPath).promise;
		},
		callsTo(udfPath: string) {
			return callTo(udfPath).count;
		},
		failNext(udfPath: string) {
			const call = callTo(udfPath);
			const next = Promise.withResolvers<undefined>();
			call.requestId = undefined;
			call.frame = undefined;
			call.promise = next.promise;
			call.resolve = next.resolve;
			call.reject = next.reject;
		},
		forward(udfPath: string) {
			const call = callTo(udfPath);
			if (call.frame === undefined) throw new Error(`${udfPath} has not been called`);
			const frame = call.frame;
			call.frame = undefined;
			upstream?.send(frame);
		},
		failWithServerError(udfPath: string) {
			const call = callTo(udfPath);
			if (call.requestId === undefined) throw new Error(`${udfPath} has not been called`);
			call.frame = undefined;
			browser?.send(
				JSON.stringify({
					type: 'MutationResponse',
					requestId: call.requestId,
					success: false,
					result: 'Server Error',
					logLines: []
				})
			);
		}
	};
}

export async function pausableSync(page: Page) {
	const queued: Frame[] = [];
	let browser: WebSocketRoute | undefined;
	let paused = false;

	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		browser = socket;
		const server = socket.connectToServer();
		socket.onMessage((frame) => {
			server.send(frame);
		});
		server.onMessage((frame) => {
			if (paused) queued.push(frame);
			else socket.send(frame);
		});
	});

	return {
		pause() {
			paused = true;
		},
		resume() {
			paused = false;
			for (const frame of queued.splice(0)) browser?.send(frame);
		}
	};
}

interface Modification {
	type?: unknown;
	queryId?: unknown;
}

interface Transition {
	type: 'Transition';
	endVersion?: unknown;
	modifications?: Modification[];
}

function assembledTransition(frame: Frame, chunks: string[]): Transition | 'partial' | undefined {
	const message = parse(frame) as {
		type?: unknown;
		chunk?: string;
		partNumber?: number;
		totalParts?: number;
	};
	if (message.type === 'Transition') return message as Transition;
	if (message.type !== 'TransitionChunk') return undefined;
	chunks.push(message.chunk ?? '');
	if (chunks.length < (message.totalParts ?? 0)) return 'partial';
	return parse(chunks.splice(0).join('')) as Transition;
}

function querySetChanges(frame: Frame) {
	const message = parse(frame) as {
		type?: unknown;
		modifications?: { type?: unknown; queryId?: unknown; udfPath?: unknown }[];
	};
	return message.type === 'ModifyQuerySet' ? (message.modifications ?? []) : [];
}

export async function withholdQueryResult(page: Page, udfPath: string) {
	const queryIds = new Set<unknown>();
	const heldOrder: unknown[] = [];
	const releasedIds = new Set<unknown>();
	const receivedIds = new Set<unknown>();
	const pathOf = new Map<unknown, unknown>();
	const passedPaths = new Set<unknown>();
	const waiters: { paths: string[]; resolve: () => void }[] = [];
	const receivedWaiters: { index: number; resolve: () => void }[] = [];
	const withheld = new Map<unknown, Modification>();
	const chunks: string[] = [];
	let browser: WebSocketRoute | undefined;
	let lastVersion: unknown;
	let withholding = true;
	const { promise: dropped, resolve: markDropped } = Promise.withResolvers<undefined>();

	const notifyWaiters = () => {
		for (const waiter of waiters.splice(0)) {
			if (waiter.paths.every((path) => passedPaths.has(path))) waiter.resolve();
			else waiters.push(waiter);
		}
		for (const waiter of receivedWaiters.splice(0)) {
			const id = heldOrder[waiter.index];
			if (id !== undefined && receivedIds.has(id)) waiter.resolve();
			else receivedWaiters.push(waiter);
		}
	};

	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		browser = socket;
		const server = socket.connectToServer();
		socket.onMessage((frame) => {
			for (const change of querySetChanges(frame)) {
				if (change.type === 'Add') pathOf.set(change.queryId, change.udfPath);
				if (change.type === 'Add' && change.udfPath === udfPath) {
					queryIds.add(change.queryId);
					heldOrder.push(change.queryId);
				}
				if (change.type === 'Remove' && queryIds.has(change.queryId)) markDropped(undefined);
			}
			server.send(frame);
		});
		server.onMessage((frame) => {
			const transition = withholding ? assembledTransition(frame, chunks) : undefined;
			if (transition === 'partial') return;
			if (transition === undefined) {
				socket.send(frame);
				return;
			}
			lastVersion = transition.endVersion;
			const passed: Modification[] = [];
			for (const change of transition.modifications ?? []) {
				if (!queryIds.has(change.queryId) || releasedIds.has(change.queryId)) passed.push(change);
				else if (change.type === 'QueryRemoved') withheld.delete(change.queryId);
				else {
					withheld.set(change.queryId, change);
					receivedIds.add(change.queryId);
				}
			}
			socket.send(JSON.stringify({ ...transition, modifications: passed }));
			for (const change of passed) {
				if (change.type === 'QueryUpdated') passedPaths.add(pathOf.get(change.queryId));
			}
			notifyWaiters();
		});
	});

	return {
		dropped,
		count() {
			return heldOrder.length;
		},
		received(index: number): Promise<void> {
			const id = heldOrder[index];
			if (id !== undefined && receivedIds.has(id)) return Promise.resolve();
			const { promise, resolve } = Promise.withResolvers<undefined>();
			receivedWaiters.push({
				index,
				resolve: () => {
					resolve(undefined);
				}
			});
			return promise;
		},
		releaseOne(index: number) {
			const id = heldOrder[index];
			if (id === undefined) throw new Error(`No ${udfPath} query #${String(index)} recorded`);
			releasedIds.add(id);
			const change = withheld.get(id);
			if (change === undefined) return;
			withheld.delete(id);
			browser?.send(
				JSON.stringify({
					type: 'Transition',
					startVersion: lastVersion,
					endVersion: lastVersion,
					modifications: [change]
				})
			);
		},
		resultsReachBrowser(...paths: string[]): Promise<void> {
			if (paths.every((path) => passedPaths.has(path))) return Promise.resolve();
			const { promise, resolve } = Promise.withResolvers<undefined>();
			waiters.push({
				paths,
				resolve: () => {
					resolve(undefined);
				}
			});
			return promise;
		},
		release() {
			withholding = false;
			if (withheld.size === 0) return;
			browser?.send(
				JSON.stringify({
					type: 'Transition',
					startVersion: lastVersion,
					endVersion: lastVersion,
					modifications: [...withheld.values()]
				})
			);
			withheld.clear();
		}
	};
}

export async function failQueryResult(page: Page, udfPath: string) {
	const queryIds = new Set<unknown>();
	const chunks: string[] = [];
	let errorData: unknown;

	await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
		const server = socket.connectToServer();
		socket.onMessage((frame) => {
			for (const change of querySetChanges(frame)) {
				if (change.type === 'Add' && change.udfPath === udfPath) queryIds.add(change.queryId);
				if (change.type === 'Remove') queryIds.delete(change.queryId);
			}
			server.send(frame);
		});
		server.onMessage((frame) => {
			const transition = assembledTransition(frame, chunks);
			if (transition === 'partial') return;
			if (transition === undefined) {
				socket.send(frame);
				return;
			}
			const modifications = (transition.modifications ?? []).map((change) =>
				change.type === 'QueryUpdated' && queryIds.has(change.queryId)
					? {
							type: 'QueryFailed',
							queryId: change.queryId,
							errorMessage: `${udfPath} failed`,
							...(errorData === undefined ? {} : { errorData }),
							logLines: [],
							journal: null
						}
					: change
			);
			socket.send(JSON.stringify({ ...transition, modifications }));
		});
	});

	return {
		withErrorData(data: unknown) {
			errorData = data;
		}
	};
}
