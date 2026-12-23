export type TlaValue = string | number | boolean | TlaValue[] | Map<string, TlaValue>;

const TOKEN = /\s*(<<|>>|\|->|:>|@@|[[\](){},]|"[^"]*"|-?\d+|\w+)/y;

function tokensOf(text: string): string[] {
	const tokens: string[] = [];
	TOKEN.lastIndex = 0;
	for (let match = TOKEN.exec(text); match !== null; match = TOKEN.exec(text)) {
		tokens.push(match[1] ?? '');
	}
	return tokens;
}

function nameOf(value: TlaValue) {
	if (typeof value === 'object') throw new Error('A TLC function has a compound key.');
	return String(value);
}

function parseValue(text: string): TlaValue {
	const tokens = tokensOf(text);
	let at = 0;
	const take = () => {
		const token = tokens[at++];
		if (token === undefined) throw new Error(`TLC value ends too soon: ${text}`);
		return token;
	};
	const listUntil = (end: string) => {
		const items: TlaValue[] = [];
		while (tokens[at] !== end) {
			items.push(value());
			if (tokens[at] === ',') at++;
		}
		at++;
		return items;
	};
	const value = (): TlaValue => {
		const token = take();
		if (token === '<<') return listUntil('>>');
		if (token === '{') return listUntil('}');
		if (token === '[') {
			const fields = new Map<string, TlaValue>();
			while (tokens[at] !== ']') {
				const name = take();
				at++;
				fields.set(name, value());
				if (tokens[at] === ',') at++;
			}
			at++;
			return fields;
		}
		if (token === '(') {
			const entries = new Map<string, TlaValue>();
			while (tokens[at] !== ')') {
				const key = value();
				at++;
				entries.set(Array.isArray(key) ? key.map(nameOf).join('/') : nameOf(key), value());
				if (tokens[at] === '@@') at++;
			}
			at++;
			return entries;
		}
		if (token.startsWith('"')) return token.slice(1, -1);
		if (token === 'TRUE' || token === 'FALSE') return token === 'TRUE';
		return /^-?\d+$/.test(token) ? Number(token) : token;
	};
	return value();
}

function textOf(value: TlaValue | undefined): string {
	return JSON.stringify(value, (_, part: unknown) =>
		part instanceof Map ? [...(part as Map<string, unknown>)].toSorted() : part
	);
}

export class ModelState {
	readonly #vars: Map<string, TlaValue>;

	constructor(vars: Map<string, TlaValue>) {
		this.#vars = vars;
	}

	equals(other: ModelState) {
		return textOf(this.#vars) === textOf(other.#vars);
	}

	differsAt(other: ModelState, ...path: readonly (string | number)[]) {
		return textOf(this.at(...path)) !== textOf(other.at(...path));
	}

	at(...path: readonly (string | number)[]): TlaValue | undefined {
		let value: TlaValue | undefined;
		for (const [depth, step] of path.entries()) {
			if (depth === 0) value = this.#vars.get(String(step));
			else if (Array.isArray(value)) value = value[Number(step)];
			else value = value instanceof Map ? value.get(String(step)) : undefined;
		}
		return value === 'None' ? undefined : value;
	}

	number(...path: readonly (string | number)[]) {
		return Number(this.at(...path) ?? 0);
	}

	text(name: string) {
		const value = this.at(name);
		if (typeof value !== 'string') throw new Error(`${name} is not text in the TLC output.`);
		return value;
	}

	calls(): Map<string, TlaValue>[] {
		return this.list('calls').filter((call) => call instanceof Map);
	}

	list(...path: readonly (string | number)[]): readonly TlaValue[] {
		const value = this.at(...path);
		return Array.isArray(value) ? value : [];
	}
}

export function readTrace(text: string): ModelState[] {
	const states: ModelState[] = [];
	for (const block of text.split(/^(?:STATE_\d+ ==|(?:State )?\d+: <.*>)\s*$/m).slice(1)) {
		const vars = new Map<string, TlaValue>();
		const body = block.split(/\n\s*\n/)[0] ?? '';
		for (const conjunct of body.split(/^\/\\ /m).slice(1)) {
			const [, name = '', value = ''] = /^(\w+) = ([\s\S]*)$/.exec(conjunct) ?? [];
			vars.set(name, parseValue(value));
		}
		states.push(new ModelState(vars));
	}
	return states;
}

export const MODEL_MONTHS = ['October', 'November'] as const;
export const MODEL_CATEGORIES = ['A', 'B'] as const;
export type ModelMonth = (typeof MODEL_MONTHS)[number];
export type ModelCategory = (typeof MODEL_CATEGORIES)[number];

export type Step =
	| { do: 'type'; category: ModelCategory; kind: 'set' | 'delta'; amount: number }
	| { do: 'escape' | 'retry'; category: ModelCategory }
	| { do: 'move' | 'plan' | 'undo' | 'redo' | 'changeMonth' | 'closePage' }
	| { do: 'commit' | 'refuse' | 'conflict' | 'failRead' | 'waitForRetry' | 'outsideWrite' }
	| { do: 'transition'; answers: number }
	| { do: 'continue' };

type Spent = (event: string) => boolean;

function rowStep(before: ModelState, after: ModelState, spent: Spent): Step | undefined {
	if (!['edits', 'restores', 'retries'].some(spent)) return undefined;
	const month = before.text('month');
	const changed = (name: string) =>
		MODEL_CATEGORIES.find((category) => before.differsAt(after, name, `${month}/${category}`));
	const category = changed('queued') ?? changed('edits');
	if (category === undefined) throw new Error('No row changed after a row action.');
	if (spent('restores')) return { do: 'escape', category };
	if (spent('retries')) return { do: 'retry', category };
	const edit = after.number('budgets', 'edits');
	const key = `${month}/${category}`;
	const result = after.at('queued', key, 'amount') ?? after.at('edits', key, 'amount');
	const typed = 1000 * edit;
	return result === typed
		? { do: 'type', category, kind: 'set', amount: typed }
		: { do: 'type', category, kind: 'delta', amount: edit };
}

function pageStep(before: ModelState, after: ModelState, spent: Spent): Step | undefined {
	if (spent('moves')) return { do: 'move' };
	if (spent('plans')) return { do: 'plan' };
	if (spent('switches')) return { do: 'changeMonth' };
	if (after.at('destroyed') !== before.at('destroyed')) return { do: 'closePage' };
	if (!spent('history')) return undefined;
	const month = before.text('month');
	const undone = before.list('undo', month).length > after.list('undo', month).length;
	const sent = spent('calls') ? after.calls().at(-1)?.get('kind') : undefined;
	return { do: sent === 'undo' || (sent === undefined && undone) ? 'undo' : 'redo' };
}

function serverStep(before: ModelState, after: ModelState, spent: Spent): Step {
	if (spent('outsideWrites')) return { do: 'outsideWrite' };
	if (before.list('ready').length > 0) return { do: 'continue' };
	if (spent('refusals')) return { do: 'refuse' };
	if (spent('readFailures')) return { do: 'failRead' };
	const committed = (state: ModelState) =>
		state.calls().filter((call) => call.get('status') === 'committed').length;
	if (committed(after) > committed(before)) return { do: 'commit' };
	const conflicts = after.list('ready').some((item) => {
		const call = item instanceof Map ? item.get('call') : undefined;
		return call instanceof Map && call.get('status') === 'conflict';
	});
	if (conflicts) return { do: 'conflict' };
	if (after.list('timers').length < before.list('timers').length) return { do: 'waitForRetry' };
	return {
		do: 'transition',
		answers: before.list('asked').length - after.list('asked').length
	};
}

export function stepBetween(before: ModelState, after: ModelState): Step {
	const spent = (event: string) => after.number('budgets', event) > before.number('budgets', event);
	return (
		rowStep(before, after, spent) ??
		pageStep(before, after, spent) ??
		serverStep(before, after, spent)
	);
}
