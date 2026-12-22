import { Effect, Schema, SchemaGetter, SchemaIssue } from 'effect';

import { isIsoDate } from '../../../shared/domain/date';
import type { BankRow } from './matcher';
import { parseCents } from '../../../shared/domain/money';

export class BankFileError extends Schema.TaggedError<
	BankFileError,
	{ readonly brand: unique symbol }
>()('BankFileError', {
	message: Schema.String
}) {}

export type BankFileFormat = 'capitalOneCsv' | 'capitalOneCardCsv' | 'discoverCsv' | 'qfx';

interface ParsedFile {
	format: BankFileFormat;
	source: 'csv' | 'qfx';
	rows: BankRow[];
	corrections: number;
	pending: number;
}

export interface BankFile extends Omit<ParsedFile, 'corrections' | 'pending'> {
	excluded: { beforeCutover: number; corrections: number; pending: number };
}

export const decodeBankFile = Effect.fnUntraced(function* (
	text: string,
	cutoverDate: string
): Effect.fn.Return<BankFile, BankFileError> {
	const file = /<OFX>/i.test(text) ? yield* decodeQfx(text) : yield* decodeCsv(text);
	const rows = file.rows.filter((row) => row.date >= cutoverDate);
	return {
		format: file.format,
		source: file.source,
		rows,
		excluded: {
			beforeCutover: file.rows.length - rows.length,
			corrections: file.corrections,
			pending: file.pending
		}
	};
});

function parsedString<T extends Schema.Top>(
	to: T,
	parse: (text: string) => T['Encoded'] | undefined,
	message: string
) {
	return Schema.String.pipe(
		Schema.decodeTo(to, {
			decode: SchemaGetter.transformEffect((text: string) => {
				const value = parse(text);
				return value === undefined
					? Effect.fail(new SchemaIssue.InvalidValue({ message: `${message}: “${text}”` }))
					: Effect.succeed(value);
			}),
			encode: SchemaGetter.transform(String)
		})
	);
}

const SHORT_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;
const pad = (n: string) => n.padStart(2, '0');

const CsvDate = parsedString(
	Schema.String,
	(text) => {
		const trimmed = text.trim();
		const short = SHORT_DATE.exec(trimmed);
		const iso = short
			? `${short[3]?.length === 2 ? `20${short[3]}` : (short[3] ?? '')}-${pad(short[1] ?? '')}-${pad(short[2] ?? '')}`
			: trimmed;
		return isIsoDate(iso) ? iso : undefined;
	},
	'Expected a date'
);

const OfxDate = parsedString(
	Schema.String,
	(text) => {
		const digits = /^(\d{4})(\d{2})(\d{2})/.exec(text.trim());
		const iso = digits ? `${digits[1] ?? ''}-${digits[2] ?? ''}-${digits[3] ?? ''}` : '';
		return isIsoDate(iso) ? iso : undefined;
	},
	'Expected a date'
);

const Cents = parsedString(
	Schema.Finite,
	(text) => parseCents(text.trim().replace(/^\+/, '')),
	'Expected an amount in dollars and cents'
);

const OptionalCents = parsedString(
	Schema.Finite,
	(text) => (text.trim() === '' ? 0 : parseCents(text)),
	'Expected an amount in dollars and cents'
);

const Text = parsedString(
	Schema.String,
	(text) => text.replace(/\s+/g, ' ').trim() || undefined,
	'Expected a description'
);

interface CsvProfile {
	format: BankFileFormat;
	headers: readonly string[];
	decode: (record: Record<string, string>) => Effect.Effect<BankRow, Schema.SchemaError>;
}

function csvProfile<S extends Schema.Top & { readonly DecodingServices: never }>(
	format: BankFileFormat,
	row: S & Schema.Struct<Schema.Struct.Fields>,
	toBankRow: (row: S['Type']) => BankRow
): CsvProfile {
	return {
		format,
		headers: Object.keys(row.fields),
		decode: (record) => Effect.map(Schema.decodeEffect(row)(record), toBankRow)
	};
}

const csvProfiles = [
	csvProfile(
		'capitalOneCsv',
		Schema.Struct({
			'Transaction Date': CsvDate,
			'Transaction Description': Text,
			'Transaction Type': Schema.Literals(['Debit', 'Credit']),
			'Transaction Amount': Cents
		}),
		(row) => ({
			date: row['Transaction Date'],
			amount: (row['Transaction Type'] === 'Credit' ? 1 : -1) * Math.abs(row['Transaction Amount']),
			bankText: row['Transaction Description']
		})
	),

	csvProfile(
		'capitalOneCardCsv',
		Schema.Struct({
			'Transaction Date': CsvDate,
			Description: Text,
			Debit: OptionalCents,
			Credit: OptionalCents
		}),
		(row) => ({
			date: row['Transaction Date'],
			amount: Math.abs(row.Credit) - Math.abs(row.Debit),
			bankText: row.Description
		})
	),

	csvProfile(
		'discoverCsv',
		Schema.Struct({ 'Trans. Date': CsvDate, Description: Text, Amount: Cents }),
		(row) => ({ date: row['Trans. Date'], amount: -row.Amount, bankText: row.Description })
	)
];

const unknownLayout = (columns: readonly string[]) => {
	const named = columns.filter((name) => name !== '');
	const listed = named.slice(0, 6).map((name) => `“${name}”`);
	const more = named.length - listed.length;
	const found =
		named.length === 0
			? ' It has no column names.'
			: ` Its columns are ${listed.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}.`;
	return new BankFileError({
		message: `This file is not a Capital One or Discover CSV, or a QFX file.${found} Download the CSV from your bank's transactions page.`
	});
};

const formatIssue = SchemaIssue.makeFormatterDefault();

const decodeCsv = Effect.fnUntraced(function* (
	text: string
): Effect.fn.Return<ParsedFile, BankFileError> {
	const [header = [], ...records] = yield* parseCsv(text.replace(/^\uFEFF/, ''));
	const columns = header.map((name) => name.trim());
	const profile = csvProfiles.find((candidate) =>
		candidate.headers.every((name) => columns.includes(name))
	);
	if (profile === undefined) return yield* unknownLayout(columns);
	const repeated = columns.find((name, column) => name !== '' && columns.indexOf(name) !== column);
	if (repeated !== undefined) {
		return yield* new BankFileError({
			message: `The header names the column “${repeated}” more than once, so its values are ambiguous.`
		});
	}

	const rows: BankRow[] = [];
	for (const [index, cells] of records.entries()) {
		if (cells.every((cell) => cell.trim() === '')) continue;
		if (cells.length > columns.length) {
			return yield* new BankFileError({
				message: `Row ${String(index + 2)} has ${String(cells.length)} cells but the header has ${String(columns.length)} columns. A comma may be missing its quotes.`
			});
		}
		const record = Object.fromEntries(
			columns.flatMap((name, column) => {
				const cell = cells[column];
				return cell === undefined ? [] : [[name, cell]];
			})
		);
		rows.push(
			yield* profile.decode(record).pipe(
				Effect.mapError(
					(error) =>
						new BankFileError({
							message: `Row ${String(index + 2)}: ${formatIssue(error.issue)}`
						})
				)
			)
		);
	}
	return { format: profile.format, source: 'csv', rows, corrections: 0, pending: 0 };
});

function startsField(text: string, index: number) {
	return index === 0 || ',\n\r'.includes(text.charAt(index - 1));
}

function endsField(text: string, index: number) {
	return index === text.length || ',\n\r'.includes(text.charAt(index));
}

function readQuoted(text: string, start: number): { value: string; end: number } | undefined {
	let value = '';
	for (let i = start; i < text.length; i++) {
		const char = text.charAt(i);
		if (char !== '"') {
			value += char;
		} else if (text[i + 1] === '"') {
			value += '"';
			i++;
		} else {
			return { value, end: i };
		}
	}
	return undefined;
}

function parseCsv(text: string): Effect.Effect<string[][], BankFileError> {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	for (let i = 0; i < text.length; i++) {
		const char = text.charAt(i);
		if (char === '"' && startsField(text, i)) {
			const quoted = readQuoted(text, i + 1);
			if (quoted === undefined) {
				return Effect.fail(
					new BankFileError({
						message: `Row ${String(rows.length + 1)} opens a quote that never closes, so the file may be cut off. Download it from your bank again.`
					})
				);
			}
			if (!endsField(text, quoted.end + 1)) {
				return Effect.fail(
					new BankFileError({
						message: `Row ${String(rows.length + 1)} has text after a closing quote, so the file may be damaged. Download it from your bank again.`
					})
				);
			}
			field += quoted.value;
			i = quoted.end;
		} else if (char === ',') {
			row.push(field);
			field = '';
		} else if (char === '\n' || char === '\r') {
			if (char === '\r' && text[i + 1] === '\n') i++;
			row.push(field);
			rows.push(row);
			row = [];
			field = '';
		} else {
			field += char;
		}
	}
	if (field !== '' || row.length > 0) {
		row.push(field);
		rows.push(row);
	}
	return Effect.succeed(rows);
}

const QfxTransaction = Schema.Struct({
	DTPOSTED: OfxDate,
	DTUSER: Schema.optionalKey(OfxDate),
	TRNAMT: Cents,
	FITID: Text,
	NAME: Schema.optionalKey(Schema.String),
	MEMO: Schema.optionalKey(Schema.String)
});

const decodeQfx = Effect.fnUntraced(function* (
	text: string
): Effect.fn.Return<ParsedFile, BankFileError> {
	const rows: BankRow[] = [];
	let corrections = 0;
	const postedBlocks = [
		...text.matchAll(/<STMTTRN>([\s\S]*?)(?:(<\/STMTTRN>)|(?=<STMTTRN>|<\/BANKTRANLIST>|$))/gi)
	];
	for (const [index, [, block = '', closingTag]] of postedBlocks.entries()) {
		if (closingTag === undefined) {
			return yield* new BankFileError({
				message: `Transaction ${String(index + 1)} never closes, so the file may be cut off. Download it from your bank again.`
			});
		}
		const tags: Record<string, string> = Object.fromEntries(
			[...block.matchAll(/<([A-Z0-9.]+)>([^<\r\n]*)/gi)]
				.map(([, name = '', value = '']): [string, string] => [
					name.toUpperCase(),
					decodeEntities(value).trim()
				])
				.filter(([, value]) => value !== '')
		);
		if ('CORRECTACTION' in tags) {
			corrections++;
			continue;
		}
		const transaction = yield* Schema.decodeUnknownEffect(QfxTransaction)(tags).pipe(
			Effect.mapError(
				(error) =>
					new BankFileError({
						message: `Transaction ${String(index + 1)}: ${formatIssue(error.issue)}`
					})
			)
		);
		const bankText = [transaction.NAME, transaction.MEMO]
			.filter((part) => part !== undefined)
			.join(' ')
			.replace(/\s+/g, ' ')
			.trim();
		if (bankText === '') {
			return yield* new BankFileError({
				message: `Transaction ${String(index + 1)}: Expected a name or memo`
			});
		}
		rows.push({
			date: transaction.DTUSER ?? transaction.DTPOSTED,
			amount: transaction.TRNAMT,
			bankText,
			sourceId: transaction.FITID
		});
	}
	return {
		format: 'qfx',
		source: 'qfx',
		rows,
		corrections,
		pending: text.match(/<STMTTRNP>/gi)?.length ?? 0
	};
});

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
		if (name.startsWith('#')) {
			const hex = name.startsWith('#x') || name.startsWith('#X');
			const code = hex ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
			const namesACharacter = code <= 0x10ffff;
			return namesACharacter ? String.fromCodePoint(code) : entity;
		}
		return ENTITIES[name.toLowerCase()] ?? entity;
	});
}
