import { mkdirSync, symlinkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('typed Convex checks distinguish a database returned by a helper from built-in collections', () => {
	const cwd = mkdtempSync(join(tmpdir(), 'budge-convex-'));
	try {
		symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
		mkdirSync(join(cwd, 'convex'));
		writeFileSync(
			join(cwd, 'convex/tsconfig.json'),
			JSON.stringify({
				compilerOptions: { moduleResolution: 'bundler', module: 'ESNext', strict: true },
				include: ['*.ts']
			})
		);
		writeFileSync(
			join(cwd, 'convex/example.ts'),
			`import type {GenericDatabaseReader,GenericDataModel} from 'convex/server';
declare function reader(): GenericDatabaseReader<GenericDataModel>;
declare const id: never;
reader().get(id);
reader().query('accounts').filter(q=>q.eq(q.field('name'),'A'));
reader().get('accounts', id);
new Map().get(id);
[1,2].filter(Boolean);`
		);
		writeFileSync(
			join(cwd, 'convex/transactions.ts'),
			`import type {GenericDatabaseReader,GenericDataModel} from 'convex/server';
type QueryCtx = {db: GenericDatabaseReader<GenericDataModel>};
function narrowestIndex(ctx: QueryCtx, filters: object) { return ctx.db.query('transactions'); }
export async function auditNewFilter(ctx: QueryCtx) {
  return await narrowestIndex(ctx, {}).order('desc').filter(() => true).collect();
}
export async function filtered(ctx: QueryCtx) {
  await narrowestIndex(ctx, {}).order('desc').filter(() => true).collect();
  return await narrowestIndex(ctx, {}).order('desc').filter(q => q.and(true, true)).paginate({cursor:null,numItems:1});
}`
		);
		const result = spawnSync('bun', [resolve('scripts/lint/convex-typed-lint.ts')], {
			cwd,
			encoding: 'utf8'
		});
		expect(result.status, result.stderr).toBe(1);
		const lines = result.stderr.trim().split('\n');
		expect(lines).toHaveLength(4);
		expect(lines[0]).toMatch(/example\.ts:4:\d+ local\/explicit-table-ids/);
		expect(lines[1]).toMatch(/example\.ts:5:\d+ local\/no-filter-in-query/);
		expect(lines[2]).toMatch(/transactions\.ts:5:\d+ local\/no-filter-in-query/);
		expect(lines[3]).toMatch(/transactions\.ts:8:\d+ local\/no-filter-in-query/);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
