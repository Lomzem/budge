import type { ConvexClient } from 'convex/browser';

import { api } from '$convex/_generated/api';
import { toCsv } from './domain/csv';
import { readAllPages } from './domain/pages';

export type BudgetExport = Record<string, Record<string, unknown>[]>;

const pageSize = 500;

export async function fetchExport(client: ConvexClient): Promise<BudgetExport> {
	const data: BudgetExport = {};
	for (const table of await client.query(api.export.functions.tables, {})) {
		data[table] = await readAllPages(
			(paginationOpts) => client.query(api.export.functions.page, { table, paginationOpts }),
			{ numItems: pageSize }
		);
	}
	return data;
}

function download(name: string, blob: Blob | null) {
	if (!blob) return false;
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = name;
	link.click();
	setTimeout(() => {
		URL.revokeObjectURL(url);
	}, 0);
	return true;
}

export function downloadJson(data: BudgetExport, date: string) {
	return download(
		`budge-${date}.json`,
		new Blob([JSON.stringify(data, null, '\t')], { type: 'application/json' })
	);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
	for (let bit = 0; bit < 8; bit++) {
		value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
	}
	return value;
});

function crc32(bytes: Uint8Array) {
	let crc = 0xffffffff;
	for (const byte of bytes) crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 0xff] ?? 0);
	return crc ^ 0xffffffff;
}

function csvArchive(data: BudgetExport, date: string) {
	const encoder = new TextEncoder();
	const files: BlobPart[] = [];
	const directory: BlobPart[] = [];
	const modified =
		((Number(date.slice(0, 4)) - 1980) << 9) |
		(Number(date.slice(5, 7)) << 5) |
		Number(date.slice(8));
	let offset = 0;
	let directorySize = 0;
	for (const [table, rows] of Object.entries(data)) {
		const name = encoder.encode(`budge-${date}-${table}.csv`);
		const bytes = encoder.encode(toCsv(rows));
		const local = new DataView(new ArrayBuffer(30));
		local.setUint32(0, 0x04034b50, true);
		local.setUint16(4, 20, true);
		local.setUint16(6, 0x0800, true);
		local.setUint16(12, modified, true);
		local.setUint32(14, crc32(bytes), true);
		local.setUint32(18, bytes.length, true);
		local.setUint32(22, bytes.length, true);
		local.setUint16(26, name.length, true);
		files.push(local, name, bytes);

		const entry = new DataView(new ArrayBuffer(46));
		entry.setUint32(0, 0x02014b50, true);
		entry.setUint16(4, 20, true);
		new Uint8Array(entry.buffer, 6).set(new Uint8Array(local.buffer, 4));
		entry.setUint32(42, offset, true);
		directory.push(entry, name);
		offset += local.byteLength + name.length + bytes.length;
		directorySize += entry.byteLength + name.length;
	}

	const count = Object.keys(data).length;
	if (offset + directorySize >= 0xffffffff || count >= 0xffff) {
		return null;
	}
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x06054b50, true);
	end.setUint16(8, count, true);
	end.setUint16(10, count, true);
	end.setUint32(12, directorySize, true);
	end.setUint32(16, offset, true);
	return new Blob([...files, ...directory, end], { type: 'application/zip' });
}

export function downloadCsv(data: BudgetExport, date: string) {
	return download(`budge-${date}.zip`, csvArchive(data, date));
}
