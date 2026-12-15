import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

test('typed diagnostics point to authored scripts and handlers and omit generated helpers', () => {
	const folder = mkdtempSync('.svelte-kit/lint-fixture-');
	const broken = folder + '/Broken.svelte';
	const valid = folder + '/Valid.svelte';
	try {
		writeFileSync(
			broken,
			`<script module lang="ts">
fetch('/module');
</script>
<script lang="ts">
fetch('/instance');
const info = '©';
</script>
<button onclick={()=>{fetch('/template')}}>{info}</button>
<button onclick={()=>{[1].forEach(async()=>{await fetch('/')})}}>Retry</button>`
		);
		writeFileSync(
			valid,
			`<script lang="ts">
 let {name}: {name:string}=$props();
 let count=$state(0);
</script>
<button onclick={()=>{count+=1}}>{name} {count}</button>`
		);
		const result = spawnSync('bun', ['scripts/lint/svelte-typed-lint.ts', broken, valid], {
			encoding: 'utf8'
		});
		expect(result.status, result.stderr).toBe(1);
		const lines = result.stderr.trim().split('\n');
		expect(lines).toHaveLength(4);
		for (const line of [2, 5, 8])
			expect(
				lines.some(
					(d) =>
						d.startsWith(broken + ':' + String(line) + ':') && d.includes('no-floating-promises')
				)
			).toBe(true);
		expect(
			lines.some((d) => d.startsWith(broken + ':9:') && d.includes('no-misused-promises'))
		).toBe(true);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});
