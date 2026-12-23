export type KeypadOperator = '+' | '−' | '*' | '/';
type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
export type KeypadKey = Digit | '.' | KeypadOperator | 'delete' | 'clear';

export interface KeypadEntry {
	readonly text: string;
	readonly operator: KeypadOperator | null;
	readonly point?: true;
}

const CLEARED: KeypadEntry = { text: '0', operator: null };
const GLYPHS: Readonly<Record<KeypadOperator, string>> = { '+': '+', '−': '−', '*': '×', '/': '÷' };
const MONEY_DECIMALS = 2;
const FACTOR_DECIMALS = 18;

function isOperator(key: string | undefined): key is KeypadOperator {
	return key !== undefined && Object.hasOwn(GLYPHS, key);
}

function append(entry: KeypadEntry, key: Digit | '.'): KeypadEntry {
	const text = entry.operator === null ? entry.text : `${entry.text}${entry.operator}0`;
	const number = /[\d.]*$/.exec(text)?.[0] ?? '';
	const decimals = number.split('.')[1]?.length;
	if (key === '.') return decimals === undefined ? { text, operator: null, point: true } : entry;
	if (entry.point) return { text: `${text}.${key}`, operator: null };
	if (number === '0') return { text: text.slice(0, -1) + key, operator: null };
	const limit = /[*/][\d.]*$/.test(text) ? FACTOR_DECIMALS : MONEY_DECIMALS;
	return decimals === limit ? entry : { text: text + key, operator: null };
}

function erase({ text, operator, point }: KeypadEntry): KeypadEntry {
	if (operator !== null || point) return { text, operator: null };
	const rest = text.slice(0, -1);
	const last = rest.at(-1);
	if (/^[+−]?$/.test(rest)) return CLEARED;
	if (last === '.') return { text: rest.slice(0, -1), operator: null, point: true };
	if (isOperator(last)) return { text: rest.slice(0, -1), operator: last };
	return { text: rest, operator: null };
}

export function press(entry: KeypadEntry, fresh: boolean, key: KeypadKey): KeypadEntry {
	if (key === 'clear' || (fresh && key === 'delete')) return CLEARED;
	if (key === 'delete') return erase(entry);
	if (isOperator(key))
		return { text: fresh ? entry.text.replaceAll(',', '') : entry.text, operator: key };
	return append(fresh ? CLEARED : entry, key);
}

export function displayed({ text, operator, point }: KeypadEntry): string {
	const shown = text.replace(/[+−*/]/g, (sign, at) =>
		at > 0 && isOperator(sign) ? ` ${GLYPHS[sign]} ` : sign
	);
	if (operator !== null) return `${shown} ${GLYPHS[operator]}`;
	return point ? shown + '.' : shown;
}

const NAMED_KEYS: Readonly<Partial<Record<string, KeypadKey>>> = {
	'-': '−',
	Backspace: 'delete',
	Delete: 'clear'
};

function isTyped(name: string): name is Digit | '.' | KeypadOperator {
	return /^[\d.]$/.test(name) || isOperator(name);
}

export function keypadKeyFor(name: string): KeypadKey | undefined {
	if (isTyped(name)) return name;
	return Object.hasOwn(NAMED_KEYS, name) ? NAMED_KEYS[name] : undefined;
}
