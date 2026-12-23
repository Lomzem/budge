export type KeypadOperator = '+' | '−' | '*' | '/';
export type KeypadTrailing = KeypadOperator | '.';
type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
export type KeypadKey = Digit | '.' | KeypadOperator | 'delete' | 'clear';

export interface KeypadEntry {
	readonly text: string;
	readonly trailing: KeypadTrailing | null;
}

const CLEARED: KeypadEntry = { text: '0', trailing: null };
const GLYPHS: Readonly<Record<KeypadOperator, string>> = { '+': '+', '−': '−', '*': '×', '/': '÷' };
const MONEY_DECIMALS = 2;
const FACTOR_DECIMALS = 18;

function isOperator(key: string | null | undefined): key is KeypadOperator {
	return key !== null && key !== undefined && Object.hasOwn(GLYPHS, key);
}

function append(entry: KeypadEntry, key: Digit | '.'): KeypadEntry {
	const text = isOperator(entry.trailing) ? `${entry.text}${entry.trailing}0` : entry.text;
	const number = /[\d.]*$/.exec(text)?.[0] ?? '';
	const decimals = number.split('.')[1]?.length;
	if (key === '.') return decimals === undefined ? { text, trailing: '.' } : entry;
	if (entry.trailing === '.') return { text: `${text}.${key}`, trailing: null };
	if (number === '0') return { text: text.slice(0, -1) + key, trailing: null };
	const limit = /[*/][\d.]*$/.test(text) ? FACTOR_DECIMALS : MONEY_DECIMALS;
	return decimals === limit ? entry : { text: text + key, trailing: null };
}

function erase({ text, trailing }: KeypadEntry): KeypadEntry {
	if (trailing !== null) return { text, trailing: null };
	const rest = text.slice(0, -1);
	const last = rest.at(-1);
	if (/^[+−]?$/.test(rest)) return CLEARED;
	if (last === '.' || isOperator(last)) return { text: rest.slice(0, -1), trailing: last };
	return { text: rest, trailing: null };
}

export function press(entry: KeypadEntry, fresh: boolean, key: KeypadKey): KeypadEntry {
	if (key === 'clear' || (fresh && key === 'delete')) return CLEARED;
	if (key === 'delete') return erase(entry);
	if (isOperator(key))
		return { text: fresh ? entry.text.replaceAll(',', '') : entry.text, trailing: key };
	return append(fresh ? CLEARED : entry, key);
}

export function displayed({ text, trailing }: KeypadEntry): string {
	const shown = text.replace(/[+−*/]/g, (sign, at) =>
		at > 0 && isOperator(sign) ? ` ${GLYPHS[sign]} ` : sign
	);
	if (trailing === null) return shown;
	return trailing === '.' ? shown + '.' : `${shown} ${GLYPHS[trailing]}`;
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
