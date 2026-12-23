import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';

import { api } from '../../../convex/_generated/api';
import { startBudget, useOwnerEnv } from '../../../convex/test.helper';
import { startSession } from './session';
import {
	MODEL_CATEGORIES,
	MODEL_MONTHS,
	type ModelState,
	readTrace,
	type Step,
	stepBetween
} from './trace';

const MONTHS = { October: '2026-10', November: '2026-11' } as const;
const today = '2026-10-15';

useOwnerEnv();
beforeEach(() => {
	vi.useFakeTimers({ now: new Date(`${today}T19:00:00Z`) });
	vi.spyOn(console, 'error').mockReturnValue(undefined);
	vi.spyOn(console, 'log').mockReturnValue(undefined);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function openBudget() {
	const backend = await startBudget({
		accounts: { Checking: ['cash', 300_000] },
		groups: { Everyday: ['Groceries', 'Rent'] }
	});
	const { Groceries: A, Rent: B } = backend.categories;
	const ids = { A, B };
	const write = (month: string, categoryId: typeof A, amount: number) =>
		backend.owner.mutation(api.budget.functions.setAssigned, { month, categoryId, amount });
	const saved = async (month: string) => {
		const view = await backend.owner.query(api.budget.functions.month, { month, today });
		const rows = view.groups.flatMap((group) => group.categories);
		return { A: rows.find((r) => r.id === A)?.assigned, B: rows.find((r) => r.id === B)?.assigned };
	};
	for (const month of MODEL_MONTHS) {
		for (const category of MODEL_CATEGORIES) await write(MONTHS[month], ids[category], 100);
	}
	const session = await startSession(backend, MONTHS.October);
	await session.sendTransition(1);
	const { budget } = session;
	const timersAtRest = vi.getTimerCount();

	const act = (step: Step) => {
		const { month } = budget;
		switch (step.do) {
			case 'type':
				budget.submitAssignment(
					month,
					ids[step.category],
					{ kind: step.kind, amount: step.amount },
					0
				);
				return;
			case 'escape':
				budget.restore(month, ids[step.category]);
				return;
			case 'retry':
				budget.retry(month, ids[step.category]);
				return;
			case 'move':
				budget.moveMoney(A, B, 10).catch(() => undefined);
				return;
			case 'plan':
				void budget.applyPlan([{ categoryId: A, amount: 300 }], { label: 'Plan' });
				return;
			case 'undo':
				void budget.undo();
				return;
			case 'redo':
				void budget.redo();
				return;
			case 'changeMonth':
				if (month === MONTHS.October) budget.next();
				else budget.previous();
				return;
			default:
				throw new Error(`${step.do} is not something the user does.`);
		}
	};

	const run = async (step: Step) => {
		switch (step.do) {
			case 'continue':
				return;
			case 'commit':
			case 'conflict':
				expect(await session.answerMutation(), 'the server answer').toBe(step.do);
				return;
			case 'refuse':
				await session.rejectMutation();
				return;
			case 'transition':
				await session.sendTransition(step.answers);
				return;
			case 'failRead':
				await session.sendTransition(1, true);
				return;
			case 'waitForRetry':
				await vi.advanceTimersByTimeAsync(10_000);
				await session.settle();
				return;
			case 'outsideWrite':
				await write(MONTHS.October, A, ((await saved(MONTHS.October)).A ?? 0) + 7);
				session.countOutsideWrite();
				return;
			case 'closePage':
				await session.closePage();
				return;
			default:
				act(step);
				await session.settle();
		}
	};

	const observe = async (open: boolean) => ({
		page: open && {
			month: budget.month,
			shown: budget.shown?.month,
			rows: budget.shown?.groups.flatMap((group) => group.categories.map((row) => row.assigned)),
			undo: budget.undoLabel !== null,
			redo: budget.redoLabel !== null,
			retryTimers: vi.getTimerCount() - timersAtRest
		},
		saved: [await saved(MONTHS.October), await saved(MONTHS.November)],
		unanswered: session.waitingMutations(),
		cells: MODEL_MONTHS.flatMap((month) =>
			MODEL_CATEGORIES.map((category) => {
				const { amount, saving, refused, pending, queued } = budget.assignment(
					MONTHS[month],
					ids[category]
				);
				return { amount, saving, refused, pending, queued };
			})
		)
	});
	return { run, observe, end: session.end };
}

function predict(
	state: ModelState
): Awaited<ReturnType<Awaited<ReturnType<typeof openBudget>>['observe']>> {
	const month = state.at('month') as keyof typeof MONTHS;
	const shown = state.at('seen', 'month') as keyof typeof MONTHS;
	const saved = (name: string) => ({
		A: state.number('server', `${name}/A`),
		B: state.number('server', `${name}/B`)
	});
	return {
		page: state.at('destroyed') === false && {
			month: MONTHS[month],
			shown: MONTHS[shown],
			rows: MODEL_CATEGORIES.map((category) => state.number('seen', 'rows', category, 'shown')),
			undo: state.list('undo', month).length > 0,
			redo: state.list('redo', month).length > 0,
			retryTimers: state.list('timers').length
		},
		saved: [saved('October'), saved('November')],
		unanswered: state
			.list('calls')
			.filter((call) => call instanceof Map && call.get('status') === 'sent').length,
		cells: MODEL_MONTHS.flatMap((name) =>
			MODEL_CATEGORIES.map((category) => {
				const key = `${name}/${category}`;
				const status = state.at('edits', key, 'status');
				const kind = state.at('queued', key, 'kind') as 'set' | 'delta' | undefined;
				return {
					amount: status === undefined ? undefined : state.number('edits', key, 'amount'),
					saving: status === 'saving',
					refused: status === 'refused',
					pending: state.number('pending', key) > 0,
					queued:
						kind === undefined ? undefined : { kind, amount: state.number('queued', key, 'amount') }
				};
			})
		)
	};
}

const source = process.env.BUDGET_QUEUE_TRACES ?? '';
const files = statSync(source).isDirectory()
	? readdirSync(source).map((name) => join(source, name))
	: [source];

test.each(files)('%s', async (file) => {
	const states = readTrace(readFileSync(file, 'utf8'));
	expect(states.length).toBeGreaterThan(1);
	const { run, observe, end } = await openBudget();
	onTestFinished(end);
	const story: string[] = [];
	for (const [index, after] of states.entries()) {
		const before = states[index - 1];
		if (before !== undefined && !before.equals(after)) {
			const step = stepBetween(before, after);
			story.push(JSON.stringify(step));
			await run(step);
		}
		if (after.list('ready').length === 0) {
			expect(
				await observe(after.at('destroyed') === false),
				`state ${String(index + 1)} after\n${story.join('\n')}`
			).toEqual(predict(after));
		}
	}
});
