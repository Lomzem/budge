export const cases: [string, string, string, number][] = [
	['owned-writes', 'convex/case0.ts', 'read(await ctx.db.query("transactions").collect());', 0],
	['owned-writes', 'convex/case1.ts', 'read(ctx.db.get);', 0],
	[
		'owned-writes',
		'convex/case2.ts',
		'function save(ctx) { return ctx.db.patch("accounts", id, {}); } save(ctx);',
		0
	],
	['owned-writes', 'convex/case3.ts', 'ctx.db.patch("accounts", id, { name });', 0],
	['owned-writes', 'convex/case4.ts', 'ctx.db.get("transactions", id);', 0],
	['owned-writes', 'convex/case5.ts', 'ctx.db.query("imports");', 0],
	['owned-writes', 'convex/case6.ts', 'cache.patch("transactions", id, {});', 0],
	[
		'owned-writes',
		'convex/case7.ts',
		'const writer = cache; writer.patch("transactions", id, {});',
		0
	],
	[
		'owned-writes',
		'convex/case8.ts',
		'function f() { const writer = ctx.db; } const writer = cache; writer.patch("imports", id);',
		0
	],
	[
		'owned-writes',
		'convex/case9.ts',
		'const write = ctx.db.insert; write("transactions", id, {});',
		1
	],
	[
		'owned-writes',
		'convex/case10.ts',
		'const write = ctx.db.patch; write("transactions", id, {});',
		1
	],
	[
		'owned-writes',
		'convex/case11.ts',
		'const write = ctx.db.replace; write("transactions", id, {});',
		1
	],
	[
		'owned-writes',
		'convex/case12.ts',
		'const write = ctx.db.delete; write("transactions", id, {});',
		1
	],
	[
		'owned-writes',
		'convex/case13.ts',
		'const store = ctx.db; let patch; patch = store["patch"]; patch("transactions", id, {});',
		1
	],
	[
		'owned-writes',
		'convex/case14.ts',
		'function write(store) { store.patch("transactions", id, {}) } write(ctx.db);',
		1
	],
	['owned-writes', 'convex/case15.ts', 'const store = ctx.db; helper(store);', 1],
	[
		'owned-writes',
		'convex/case16.ts',
		'function write(db) { db.patch("transactions", id, {}); }',
		1
	],
	['owned-writes', 'convex/case17.ts', 'ctx.db.insert("transactions", id, {});', 1],
	['owned-writes', 'convex/case18.ts', 'ctx.db.patch("transactions", id, {});', 1],
	['owned-writes', 'convex/case19.ts', 'ctx.db.replace("transactions", id, {});', 1],
	['owned-writes', 'convex/case20.ts', 'ctx.db.delete("transactions", id, {});', 1],
	['owned-writes', 'convex/case21.ts', 'const { db } = ctx; db.insert("imports", row);', 1],
	[
		'owned-writes',
		'convex/case22.ts',
		'const writer = ctx.db; writer.patch("transactions", id, {});',
		1
	],
	[
		'owned-writes',
		'convex/case23.ts',
		'let writer; writer = ctx.db; writer.insert("imports", row);',
		1
	],
	[
		'owned-writes',
		'convex/case24.ts',
		'const { db: writer } = ctx; const again = writer; again.delete("imports", id);',
		1
	],
	[
		'owned-writes',
		'convex/case25.ts',
		'const { patch } = ctx.db; patch("transactions", id, {});',
		1
	],
	['owned-writes', 'convex/case26.ts', 'ctx["db"]["delete"]("imports", id);', 1],
	['owned-writes', 'convex/case27.ts', 'ctx.db.patch(id, { cleared: "cleared" });', 1],
	['owned-writes', 'convex/case28.ts', 'ctx.db.patch(table, id, {});', 1],
	[
		'no-effect-defects',
		'src/case29.ts',
		'import * as E from "effect/Effect"; E.fail("retryable");',
		0
	],
	[
		'no-effect-defects',
		'src/case30.ts',
		'import { fail } from "effect/Effect"; fail("retryable");',
		0
	],
	[
		'no-effect-defects',
		'src/case31.ts',
		'import * as Fx from "effect"; Fx.Effect.fail("retryable");',
		0
	],
	[
		'no-effect-defects',
		'src/case32.ts',
		'import * as E from "effect/Effect"; function f(E) { E.orDie(x); }',
		0
	],
	[
		'no-effect-defects',
		'src/case33.ts',
		'import { orDie as fatal } from "effect/Effect"; function f(fatal) { fatal(x); }',
		0
	],
	[
		'no-effect-defects',
		'src/case34.ts',
		'import * as Fx from "effect"; function f(Fx) { Fx.Effect.orDie(x); }',
		0
	],
	[
		'no-effect-defects',
		'convex/bank/plaidClient.ts',
		'import * as E from "effect/Effect";{ class PlaidClient { static layerTest() { return E.die("unexpected"); } } }',
		0
	],
	[
		'no-effect-defects',
		'convex/bank/plaidClient.ts',
		'import { die as fatal } from "effect/Effect";{ class PlaidClient { static layerTest() { return fatal("unexpected"); } } }',
		0
	],
	[
		'no-effect-defects',
		'convex/bank/plaidClient.ts',
		'import * as Fx from "effect";{ class PlaidClient { static layerTest() { return Fx.Effect.die("unexpected"); } } }',
		0
	],
	[
		'no-effect-defects',
		'src/case38.ts',
		'import { Effect } from "effect"; function run(Effect) { const Fx = Effect; Fx.die("unrelated"); }',
		0
	],
	[
		'no-effect-defects',
		'src/case39.ts',
		'import { Effect } from "effect"; function run(Effect) { Effect.die("unrelated"); }',
		0
	],
	[
		'no-effect-defects',
		'src/case40.ts',
		'import { Effect as Fx } from "effect"; function run(Fx) { Fx.die("unrelated"); }',
		0
	],
	[
		'no-effect-defects',
		'src/case41.ts',
		'import { Effect } from "effect"; function setup() { const Fx = Effect; } function run(Fx) { Fx.die("unrelated"); }',
		0
	],
	['no-effect-defects', 'src/case42.ts', 'Effect.fail("retryable");', 0],
	[
		'no-effect-defects',
		'convex/bank/plaidClient.ts',
		'{ class PlaidClient { static layerTest() { return Effect.die("unexpected"); } } }',
		0
	],
	['no-effect-defects', 'src/case44.ts', 'import * as E from "effect/Effect"; E.die(x);', 1],
	[
		'no-effect-defects',
		'src/case45.ts',
		'import { die as fatal } from "effect/Effect"; fatal(x);',
		1
	],
	['no-effect-defects', 'src/case46.ts', 'import * as Fx from "effect"; Fx.Effect.die(x);', 1],
	['no-effect-defects', 'src/case47.ts', 'import * as E from "effect/Effect"; E.dieMessage(x);', 1],
	[
		'no-effect-defects',
		'src/case48.ts',
		'import { dieMessage as fatal } from "effect/Effect"; fatal(x);',
		1
	],
	[
		'no-effect-defects',
		'src/case49.ts',
		'import * as Fx from "effect"; Fx.Effect.dieMessage(x);',
		1
	],
	['no-effect-defects', 'src/case50.ts', 'import * as E from "effect/Effect"; E.orDie(x);', 1],
	[
		'no-effect-defects',
		'src/case51.ts',
		'import { orDie as fatal } from "effect/Effect"; fatal(x);',
		1
	],
	['no-effect-defects', 'src/case52.ts', 'import * as Fx from "effect"; Fx.Effect.orDie(x);', 1],
	['no-effect-defects', 'src/case53.ts', 'import * as E from "effect/Effect"; E.orDieWith(x);', 1],
	[
		'no-effect-defects',
		'src/case54.ts',
		'import { orDieWith as fatal } from "effect/Effect"; fatal(x);',
		1
	],
	[
		'no-effect-defects',
		'src/case55.ts',
		'import * as Fx from "effect"; Fx.Effect.orDieWith(x);',
		1
	],
	['no-effect-defects', 'src/case56.ts', 'import { orDie } from "effect/Effect"; orDie(x);', 1],
	[
		'no-effect-defects',
		'src/case57.ts',
		'import { Effect } from "effect"; let Fx; Fx = Effect; Fx.die("boundary");',
		1
	],
	[
		'no-effect-defects',
		'src/case58.ts',
		'import { Effect } from "effect"; const Fx = Effect; Fx.die("boundary");',
		1
	],
	['no-effect-defects', 'src/case59.ts', 'Effect.die("boundary");', 1],
	['no-effect-defects', 'src/case60.ts', 'Effect.dieMessage("boundary");', 1],
	['no-effect-defects', 'src/case61.ts', 'Effect.orDie("boundary");', 1],
	['no-effect-defects', 'src/case62.ts', 'Effect.orDieWith("boundary");', 1],
	[
		'no-effect-defects',
		'src/case63.ts',
		'import { Effect as Fx } from "effect"; Fx["die"]("boundary");',
		1
	],
	[
		'no-effect-defects',
		'src/case64.ts',
		'class PlaidClient { static layerTest() { return Effect.die("unexpected"); } }',
		1
	],
	[
		'no-effect-defects',
		'convex/bank/plaidClient.ts',
		'{ class PlaidClient { static layerLive() { return Effect.die("unexpected"); } } }',
		1
	],
	[
		'no-effect-defects',
		'src/case66.ts',
		'import type { orDie } from "effect/Effect"; type F = typeof orDie;',
		0
	],
	[
		'no-effect-defects',
		'src/case67.ts',
		'import { type orDie } from "effect/Effect"; type F = typeof orDie;',
		0
	],
	[
		'no-effect-defects',
		'src/case68.ts',
		'import { orDie } from "effect/Effect"; type F = typeof orDie;',
		0
	],
	[
		'no-effect-defects',
		'src/case69.ts',
		'import { orDie } from "effect/Effect"; const f: typeof orDie = orDie;',
		1
	],
	['no-comments', 'src/case70.ts', '// oxlint-disable-next-line no-console\nconsole.log(1);', 0],
	[
		'no-comments',
		'src/case71.ts',
		'// oxlint-disable-next-line no-console -- the reason\nconsole.log(1);',
		0
	],
	['no-comments', 'src/case72.ts', 'console.log(1); // oxlint-disable-line no-console', 0],
	[
		'no-comments',
		'src/case73.ts',
		'/* oxlint-disable no-console -- a reason */\nconsole.log(1);\n/* oxlint-enable no-console */',
		0
	],
	['no-comments', 'src/case74.ts', '/* oxlint-disable */', 0],
	['no-comments', 'src/case75.ts', '// @ts-expect-error -- the reason\nconst a: string = 1;', 0],
	['no-comments', 'src/case76.ts', '// @ts-expect-error\nconst a: string = 1;', 0],
	['no-comments', 'src/case77.ts', '// @effect-diagnostics floatingEffect:off', 0],
	['no-comments', 'src/case78.ts', '// oxfmt-ignore\nconst a = [1,2];', 0],
	['no-comments', 'src/case79.ts', 'const a = 1;', 0],
	['no-comments', 'src/case80.ts', 'const text = `/* text */`;', 0],
	['no-comments', 'src/case81.ts', 'const text = `${/* x */ a}`;', 1],
	['no-comments', 'src/case82.ts', 'type Value = /* x */ string;', 1],
	['no-comments', 'src/case83.ts', 'type Value</* x */ T> = T;', 1],
	['no-comments', 'src/case84.ts', 'const a: /* x */ number = 1;', 1],
	['no-comments', 'src/case85.ts', '// a line comment\nconst a = 1;', 1],
	['no-comments', 'src/case86.ts', '/* a block comment */\nconst a = 1;', 1],
	['no-comments', 'src/case87.ts', '/** A doc comment. */\nexport function f() {}', 1],
	['no-comments', 'src/case88.ts', 'const a = 1; // a trailing comment', 1],
	['no-comments', 'src/case89.ts', '// A file header.\n// Its second line.\nimport x from "x";', 2],
	['no-comments', 'src/case90.ts', 'function f() {\n\t// inside a body\n\treturn 1;\n}', 1],
	['no-comments', 'src/case91.ts', 'const f = () => /* in an expression-bodied arrow */ 1;', 1],
	['no-comments', 'src/case92.ts', '/* oxlint-enabled because */', 1],
	['no-comments', 'src/case93.ts', '// oxlint-disable-next-line-extra rule', 1],
	['no-comments', 'src/case94.ts', '// oxfmt-ignore: explanation', 1],
	['no-comments', 'src/case95.ts', '/* oxlint-disabled because of a reason */\nconst a = 1;', 1],
	['no-comments', 'src/case96.ts', '// oxfmt-ignored here\nconst a = 1;', 1],
	['no-comments', 'src/case97.ts', '/* c8 ignore next */', 1],
	['no-comments', 'src/case98.ts', '/* istanbul ignore next */', 1],
	['no-comments', 'src/case99.ts', '// @effect-diagnostics-next-line floatingEffect:off', 1],
	['no-comments', 'src/case100.ts', '// @effect-diagnosticsExtra floatingEffect:off', 1],
	['no-comments', 'src/case101.ts', '// svelte-ignore-extra a11y_autofocus', 1],
	['no-comments', 'src/case102.ts', '// @ts-expect-error-extra', 1],
	['no-comments', 'src/case103.ts', '// @ts-ignore\nconst a: string = 1;', 1],
	['no-comments', 'src/case104.ts', '// see oxlint-disable-next-line below\nconst a = 1;', 1],
	[
		'no-comments',
		'src/case105.svelte',
		'<!-- svelte-ignore a11y_autofocus -->\n<input autofocus />',
		0
	],
	[
		'no-comments',
		'src/case106.svelte',
		'<script lang="ts">\n\t// oxlint-disable-next-line prefer-const\n\tlet a = 1;\n</script>\n<p>{a}</p>',
		0
	],
	[
		'no-comments',
		'src/case107.svelte',
		'<style>\n\t/* oxfmt-ignore */\n\tp { color: red; }\n</style>',
		0
	],
	['no-comments', 'src/case108.svelte', '<script>const value = 1;</script>{/* x */ value}', 1],
	['no-comments', 'src/case109.svelte', '<!-- A markup comment. -->\n<p>hi</p>', 1],
	[
		'no-comments',
		'src/case110.svelte',
		'<script lang="ts">\n\t/** A doc comment. */\n\tconst a = 1;\n</script>\n<p>{a}</p>',
		1
	],
	[
		'no-comments',
		'src/case111.svelte',
		'<script lang="ts">\n\t// A script comment.\n\tconst a = 1;\n</script>\n<p>{a}</p>',
		1
	],
	['no-comments', 'src/case112.svelte', '<!-- svelte-ignored a11y_autofocus -->', 1],
	[
		'no-comments',
		'src/case113.svelte',
		'<style lang="scss">\n// forbidden\np { color: red; }\n</style>',
		1
	],
	[
		'no-comments',
		'src/case114.svelte',
		'<style lang="postcss">/* forbidden */ p { color: red; }</style>',
		1
	],
	['no-comments', 'src/case115.svelte', '<style>/* forbidden */</style>', 1],
	[
		'no-comments',
		'src/case116.svelte',
		'<style>\n\t/* A style comment. */\n\tp { color: red; }\n</style>',
		1
	],
	['no-comments', 'src/case117.js', 'const f = () => 1;', 0],
	['no-comments', 'src/case118.js', 'const f = () => /* gap */ 1;', 1],
	['no-comments', 'src/case119.jsx', 'const el = <div>{/* x */}</div>;', 1],
	[
		'banned-copy',
		'src/case120.svelte',
		'<svelte:head><title>Bank · Budge</title></svelte:head>',
		0
	],
	['banned-copy', 'src/case121.svelte', "<p>Budge couldn't save that. Try again.</p>", 0],
	['banned-copy', 'src/case122.svelte', '<p>$59.98 monthly, due 1st</p>', 0],
	['banned-copy', 'src/case123.svelte', '<p>Refill to $20.00 monthly</p>', 0],
	['banned-copy', 'src/case124.svelte', '<p>Right</p><p>now</p>', 0],
	['banned-copy', 'src/case125.svelte', '<div class={"right now"}>Ready</div>', 0],
	['banned-copy', 'src/case126.svelte', '<p>Nothing needs you right now.</p>', 2],
	['banned-copy', 'src/case127.svelte', '<button aria-label={"Do it right now"}>x</button>', 1],
	['banned-copy', 'src/case128.svelte', '<p>Set aside $59.98 each month, due on the 1st</p>', 2],
	['banned-copy', 'src/case129.svelte', '<p>Starts on {date}, moved from {old}.</p>', 1],
	[
		'banned-copy',
		'src/case130.svelte',
		'<p>New transactions arrive Unapproved on each Account. Budge checks banks daily.</p>',
		1
	],
	[
		'banned-copy',
		'src/case131.svelte',
		'<p>Budge tracks money and imports bank transactions from this date</p>',
		1
	],
	[
		'banned-copy',
		'src/case132.svelte',
		'<p>Reconnect if the bank asks you to sign in again.</p>',
		1
	],
	[
		'banned-copy',
		'src/case133.svelte',
		'<p>Set aside {amount} <strong>EACH</strong>\nmonth</p>',
		1
	],
	['banned-copy', 'src/case134.svelte', '<p>Ready right now, RIGHT NOW.</p>', 2],
	[
		'banned-copy',
		'src/case135.svelte',
		'<img alt="Tip: add a photo" title="Tip: add a photo" /><input aria-label="Tip: add a name" aria-description="Tip: use your name" placeholder="Tip: name" />',
		5
	],
	[
		'banned-copy',
		'src/case136.svelte',
		'<script lang="ts">const text: string = "Note: export your data";</script>',
		1
	],
	['banned-copy', 'src/case137.svelte', "<p>{busy ? 'Saving right now' : 'Saved'}</p>", 1],
	['banned-copy', 'src/case138.svelte', "<p>{note && 'Tip: check the date'}</p>", 1],
	['banned-copy', 'src/case139.svelte', "<p>Due {due ?? 'each month'}</p>", 1],
	[
		'banned-copy',
		'src/case140.svelte',
		"<button aria-label={busy ? 'Saving' : 'Save right now'}>x</button>",
		1
	],
	['banned-copy', 'src/case141.svelte', "<p>Ready right now {open ? 'here' : 'there'}</p>", 1],
	['banned-copy', 'src/case142.svelte', "<p>{busy ? `Saving ${name} right now` : 'Saved'}</p>", 1],
	[
		'banned-copy',
		'src/case143.svelte',
		"<p>{a ? 'Ready' : 'Ready right now'}{b ? ' b' : ' B'}{c ? ' c' : ' C'}{d ? ' d' : ' D'}{e ? ' e' : ' E'}{f ? ' f' : ' F'}</p>",
		1
	],
	[
		'banned-copy',
		'src/case144.ts',
		"import 'right now'; export * from 'moved from'; import('due on the');",
		0
	],
	['banned-copy', 'src/case145.ts', 'const names = { "each month": 1, [`Tip:`]: 2 };', 0],
	[
		'banned-copy',
		'src/case146.ts',
		'const classes = cn("right now", clsx(`${what} · ${day}`));',
		0
	],
	['banned-copy', 'src/case147.ts', 'const text: string = `Set aside ${amount} each month`;', 1],
	['banned-copy', 'src/case148.ts', 'const text = `${what} · due ${day}`;', 1],
	['banned-copy', 'src/case149.ts', 'const text = "Reconnect if you lose access.";', 1],
	['concise-copy', 'src/case150.svelte', '<p>Budge tracks money from this date.</p>', 0],
	[
		'concise-copy',
		'src/case151.svelte',
		"<p>Starts on {since.toLocaleDateString('en-US', { dateStyle: 'long' })}.</p>",
		0
	],
	[
		'concise-copy',
		'src/case152.svelte',
		'<p>One two three four five six seven eight nine ten eleven twelve.</p>',
		0
	],
	[
		'concise-copy',
		'src/case153.svelte',
		'<input placeholder="Search Payees, memos and Bank Text" />',
		0
	],
	[
		'concise-copy',
		'src/case154.svelte',
		'<p class="text-muted-foreground">Budge tracks money from this date on. Bank transactions dated earlier aren\'t brought in, and each Account\'s starting balance is its balance on this date.</p>',
		1
	],
	[
		'concise-copy',
		'src/case155.svelte',
		'<p>Rename, reorder, hide, or <strong>delete</strong> Categories and their groups. <a href="/">Assign money</a> to them on the Budget.</p>',
		1
	],
	[
		'concise-copy',
		'src/case156.svelte',
		'<p>One two three four five six seven eight nine ten eleven twelve thirteen.</p>',
		1
	],
	[
		'concise-copy',
		'src/case157.svelte',
		"<p>{busy ? 'One two three four five six seven eight nine ten eleven twelve thirteen.' : 'Done.'}</p>",
		1
	],
	[
		'concise-copy',
		'src/case158.svelte',
		"<p>{a ? '' : 'one two '}{b ? '' : 'one two '}{c ? '' : 'one two '}{d ? '' : 'one two '}{e ? '' : 'one two '}{f ? '' : 'one two '}{g ? '' : 'one two'}</p>",
		1
	],
	[
		'concise-copy',
		'src/case159.svelte',
		'<p>\n\tOne two three four five six seven eight nine ten eleven twelve thirteen.\n</p>',
		1
	],
	[
		'concise-copy',
		'src/case160.svelte',
		'<button aria-label="One two three four five six seven eight nine ten eleven twelve {count}"></button><img alt="a" title="One two three four five six seven eight nine ten eleven twelve thirteen" />',
		2
	],
	[
		'shell-queries',
		'src/case161.svelte',
		'<script lang="ts">import { useQuery } from \'convex-svelte\';\nconst { settings } = getShellQueries();</script>',
		0
	],
	[
		'shell-queries',
		'src/case162.svelte',
		'<script lang="ts">import { useQuery } from \'convex-svelte\';\nconst accounts = useQuery(api.accounts.functions.list, {});</script>',
		0
	],
	[
		'shell-queries',
		'src/case163.svelte',
		'<script lang="ts">import { useQuery } from \'convex-svelte\';\nconst one = useQuery(api.categories.functions.get, { id });</script>',
		0
	],
	[
		'shell-queries',
		'src/case164.svelte',
		"<script lang=\"ts\">import { useQuery } from 'convex-svelte';\nconst count = useQuery(api.transactions.functions.unapprovedCount, () => (ready ? { accountId } : 'skip'));</script>",
		0
	],
	[
		'shell-queries',
		'src/case165.svelte',
		"<script lang=\"ts\">import { useQuery } from 'convex-svelte';\nconst count = useQuery(api.transactions.functions.unapprovedCount, () => { if (ready) { return { accountId }; } return 'skip'; });</script>",
		0
	],
	[
		'shell-queries',
		'src/case166.svelte',
		'<script lang="ts">function useQuery() {}\nconst settings = useQuery(api.cutover.functions.get, {});</script>',
		0
	],
	[
		'shell-queries',
		'src/lib/features/shell/shellQueries.svelte.ts',
		'this.settings = useQuery(api.cutover.functions.get, args);',
		0
	],
	[
		'shell-queries',
		'src/case168.svelte',
		'<script lang="ts">import { useQuery } from \'convex-svelte\';\nconst settings = useQuery(api.cutover.functions.get, {});</script>',
		1
	],
	[
		'shell-queries',
		'src/case169.svelte',
		"<script lang=\"ts\">import { useQuery } from 'convex-svelte';\nconst list = useQuery(api.categories.functions.list, () => (open ? {} : 'skip'));</script>",
		1
	],
	[
		'shell-queries',
		'src/case170.ts',
		"import { useQuery } from 'convex-svelte';\nconst count = useQuery(api.transactions.functions.unapprovedCount, {});",
		1
	],
	[
		'shell-queries',
		'src/case171.svelte',
		'<script lang="ts">import { useQuery as subscribe } from \'convex-svelte\';\nconst list = subscribe(api.payees.functions.list, () => { return {}; });</script>',
		1
	],
	[
		'shell-queries',
		'src/case172.svelte',
		"<script lang=\"ts\">import { useQuery } from 'convex-svelte';\nconst list = useQuery(api.categories.functions.list, () => { if (open) { return {}; } return 'skip'; });</script>",
		1
	],
	[
		'no-ui-prose',
		'src/case173.svelte',
		'<h1>Export</h1><div><button>Download CSV</button></div>',
		0
	],
	['no-ui-prose', 'src/case174.svelte', '<h1>Export</h1><ul><li>CSV</li></ul>', 0],
	[
		'no-ui-prose',
		'src/case175.svelte',
		'<div>Export</div><p class="text-muted-foreground">Download CSV or JSON.</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case176.svelte',
		'<h1>Export</h1><div></div><p class="text-muted-foreground">Download CSV or JSON.</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case177.svelte',
		'<div><h1>Export</h1></div><p class="text-muted-foreground">Download CSV or JSON.</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case178.svelte',
		'<h1>Transactions</h1><p class="text-muted-foreground">Net balance <span>{total}</span></p>',
		0
	],
	[
		'no-ui-prose',
		'src/case179.svelte',
		'<h1>No such Account</h1><p class="text-muted-foreground"><a href="/">All Transactions</a></p>',
		0
	],
	[
		'no-ui-prose',
		'src/case180.svelte',
		'<h1>Warning</h1><p class="text-destructive">Its Transactions move, permanently.</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case181.svelte',
		'<h1>Remove</h1><p class="text-muted-foreground">Imported ones stay.</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case182.svelte',
		"<AlertDialog.Title>Delete Groceries?</AlertDialog.Title><AlertDialog.Description>This can't be undone.</AlertDialog.Description>",
		2
	],
	[
		'no-ui-prose',
		'src/case183.svelte',
		'<header><div><h1>Bank</h1><p class="text-muted-foreground">New transactions arrive Unapproved on each Account. Budge checks banks daily.</p></div></header>',
		1
	],
	[
		'no-ui-prose',
		'src/case184.svelte',
		'<h1>Your data</h1>\n<p class="text-sm text-muted-foreground">Download CSV or JSON.</p>',
		2
	],
	[
		'no-ui-prose',
		'src/case185.svelte',
		'<h1>Start date</h1>\n<!-- help -->\n<p class="text-muted-foreground">Budge tracks money from <time>{date}</time>.</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case186.svelte',
		'<h1>Bills</h1><p class="text-muted-foreground">{#if bills}{:else}Nothing needs you right now.{/if}</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case187.svelte',
		"<h1>Export</h1><p class=\"text-muted-foreground\">{busy ? 'Saving' : 'Download CSV or JSON.'}</p>",
		1
	],
	[
		'no-ui-prose',
		'src/case188.svelte',
		'<h1>Balance</h1><p class="text-muted-foreground">Your balance expires on day 1.</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case189.svelte',
		'<h1>Bills</h1><p class="text-muted-foreground">{\'Budge pays bills for you.\'}</p>',
		1
	],
	[
		'no-ui-prose',
		'src/case190.svelte',
		'<h1>Bills</h1><p class:text-muted-foreground={quiet}>Budge pays bills for you.</p>',
		1
	],
	['no-ui-prose', 'src/case191.svelte.ts', "export const error = 'Enter a name.';", 1],
	[
		'no-ui-prose',
		'src/case192.svelte.ts',
		'export const kept = (payee: string) => `Kept your ${payee}`;',
		1
	],
	['no-ui-prose', 'src/case193.svelte.ts', "export const error = 'Name: Required';", 0],
	[
		'no-ui-prose',
		'src/case194.ts',
		"export const date = (row: { 'Trans. Date': string }) => row['Trans. Date'];",
		0
	]
];
