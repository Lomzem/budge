import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { agentToolServer } from './serve';

interface Sent {
	url: string;
	method: string;
	authorization: string | null;
	body: unknown;
}

let home = '';
let sent: Sent[] = [];
let reply = { status: 200, text: '{}' };

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'budge-agent-serve-'));
	const config = join(home, 'agent.json');
	writeFileSync(
		config,
		JSON.stringify({ siteUrl: 'https://budge.test', key: 'agent-key-synthetic', target: [] })
	);
	vi.stubEnv('BUDGE_AGENT_CONFIG', config);
	sent = [];
	reply = { status: 200, text: '{}' };
	vi.stubGlobal('fetch', (url: URL, init: RequestInit = {}) => {
		const headers = new Headers(init.headers);
		sent.push({
			url: url.toString(),
			method: init.method ?? 'GET',
			authorization: headers.get('authorization'),
			body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined
		});
		return Promise.resolve(new Response(reply.text, { status: reply.status }));
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	rmSync(home, { recursive: true, force: true });
});

async function connected() {
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	await agentToolServer().connect(serverSide);
	const client = new Client({ name: 'serve-test', version: '0.0.0' });
	await client.connect(clientSide);
	return client;
}

async function call(name: string, args: Record<string, unknown>) {
	const client = await connected();
	const result = await client.callTool({ name, arguments: args });
	const [first] = result.content as { type: string; text: string }[];
	return { isError: result.isError === true, text: first?.text ?? '' };
}

interface JsonSchema {
	properties?: Record<string, JsonSchema>;
	items?: JsonSchema;
	required?: string[];
	minItems?: number;
	maxItems?: number;
	additionalProperties?: unknown;
}

describe('the Budge MCP server', () => {
	test('lists all eleven tools with their batch limits and no chat-approval step', async () => {
		const { tools } = await (await connected()).listTools();
		const byName = new Map(tools.map((tool) => [tool.name, tool]));
		const batch = (name: string, field: string) => {
			const schema = byName.get(name)?.inputSchema as JsonSchema | undefined;
			const list = schema?.properties?.[field];
			return [list?.minItems, list?.maxItems];
		};

		expect([...byName.keys()].toSorted()).toEqual([
			'budge_accounts',
			'budge_apply_proposal',
			'budge_approve_transactions',
			'budge_assign_money',
			'budge_budget_month',
			'budge_categories',
			'budge_manage_categories',
			'budge_proposals',
			'budge_set_targets',
			'budge_transactions',
			'budge_undo_proposal'
		]);
		expect(batch('budge_manage_categories', 'operations')).toEqual([1, 50]);
		expect(batch('budge_set_targets', 'targets')).toEqual([1, 50]);
		expect(batch('budge_assign_money', 'operations')).toEqual([1, 100]);
		expect(byName.get('budge_assign_money')?.annotations?.idempotentHint).toBe(false);
		expect(batch('budge_approve_transactions', 'transactionIds')).toEqual([1, 100]);
		expect(
			(byName.get('budge_apply_proposal')?.inputSchema as JsonSchema | undefined)?.required
		).toEqual(['id']);
		for (const tool of tools) {
			expect(tool.description, tool.name).not.toMatch(/said yes|showed the owner|has not seen/);
			expect((tool.inputSchema as JsonSchema).additionalProperties, tool.name).toBe(false);
		}
	});

	test('refuses a misspelled operation field before sending anything to Budge', async () => {
		const answer = await call('budge_manage_categories', {
			operations: [{ op: 'moveCategory', categoryId: 'c1', groupID: 'g2', index: 0 }]
		});

		expect(answer.isError).toBe(true);
		expect(answer.text).toContain('groupID');
		expect(sent).toEqual([]);
	});

	test.each<[string, string, Record<string, unknown>, string]>([
		[
			'a new Category without a Group',
			'budge_manage_categories',
			{ operations: [{ op: 'createCategory', name: 'Fuel' }] },
			'groupId or newGroup'
		],
		[
			'a removed Category without a destination',
			'budge_manage_categories',
			{ operations: [{ op: 'removeCategory', categoryId: 'c1' }] },
			'destinationId or destinationNewCategory'
		],
		[
			'a removed Group with two destinations',
			'budge_manage_categories',
			{
				operations: [
					{ op: 'removeGroup', groupId: 'g1', destinationGroupId: 'g2', destinationNewGroup: 'New' }
				]
			},
			'not both'
		],
		[
			'a Category move that names neither a Group nor an index',
			'budge_manage_categories',
			{ operations: [{ op: 'moveCategory', categoryId: 'c1' }] },
			'an index'
		],
		[
			'an assignment that sets its own today',
			'budge_assign_money',
			{
				month: '2026-12',
				today: '2027-01-15',
				operations: [{ op: 'setAssigned', categoryId: 'c1', amount: 10 }]
			},
			'today'
		]
	])('refuses %s before sending anything to Budge', async (_, tool, args, mention) => {
		const answer = await call(tool, args);

		expect(answer.isError).toBe(true);
		expect(answer.text).toContain(mention);
		expect(sent).toEqual([]);
	});

	test('sends each Category operation with one of its alternatives unchanged', async () => {
		const operations = [
			{ op: 'createGroup', name: 'Car' },
			{ op: 'createCategory', name: 'Fuel', newGroup: 'Car' },
			{ op: 'moveCategory', categoryId: 'c1', index: 0 },
			{ op: 'removeCategory', categoryId: 'c2', destinationNewCategory: 'Fuel' },
			{ op: 'removeGroup', groupId: 'g1' }
		];

		const answer = await call('budge_manage_categories', { operations });

		expect(answer.isError).toBe(false);
		expect(sent.map(({ url, body }) => ({ url, body }))).toEqual([
			{ url: 'https://budge.test/agent/categories', body: { operations } }
		]);
	});

	test('refuses an unknown top-level field before sending anything to Budge', async () => {
		const answer = await call('budge_approve_transactions', {
			transactionIds: ['t1'],
			approved: true,
			dryRun: true
		});

		expect(answer.isError).toBe(true);
		expect(answer.text).toContain('dryRun');
		expect(sent).toEqual([]);
	});

	test('refuses a fraction of a cent before sending anything to Budge', async () => {
		const answer = await call('budge_set_targets', {
			targets: [{ categoryId: 'c1', target: { kind: 'monthly', amount: 10.005, mode: 'refill' } }]
		});

		expect(answer.isError).toBe(true);
		expect(answer.text).toContain('whole cents');
		expect(sent).toEqual([]);
	});

	test('forwards the caller’s request ID unchanged for each assignment attempt', async () => {
		const args = {
			requestId: 'move:April.1',
			month: '2026-04',
			operations: [{ op: 'moveMoney', fromCategoryId: 'c1', toCategoryId: 'c2', amount: 10 }]
		};
		for (const requestId of ['', '   ', 'x'.repeat(129), null]) {
			const result = await call('budge_assign_money', { ...args, requestId });
			expect(result.isError).toBe(true);
			expect(result.text).toContain('requestId');
		}
		expect(sent).toEqual([]);
		for (let attempt = 0; attempt < 2; attempt++) {
			expect((await call('budge_assign_money', args)).isError).toBe(false);
		}
		expect(sent.map(({ body }) => body)).toMatchObject([args, args]);
	});

	test("sends an assignment with the owner's local date and reports Budge's refusal as an error", async () => {
		vi.stubEnv('TZ', 'America/Los_Angeles');
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-02T07:30:00Z') });
		reply = { status: 400, text: 'operations[0].categoryId names no Category.' };
		const operations = [{ op: 'setAssigned', categoryId: 'c1', amount: -12.5 }];

		const answer = await call('budge_assign_money', { month: '2026-12', operations });

		expect(sent).toEqual([
			{
				url: 'https://budge.test/agent/budget/assign',
				method: 'POST',
				authorization: 'Bearer agent-key-synthetic',
				body: { month: '2026-12', today: '2026-12-01', operations }
			}
		]);
		expect(answer).toEqual({
			isError: true,
			text: 'Budge answered 400: operations[0].categoryId names no Category.'
		});
	});
});
