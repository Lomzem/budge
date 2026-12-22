import { expect, test } from 'vitest';
import { lint } from './rules/svelte.mjs';
const file = 'src/lib/components/example.svelte';
const rules = (source: string, path = file) => lint(path, source).map((d) => d.rule);
const badge =
	"<script lang=\"ts\">\n\tlet {\n\t\tcount,\n\t\tlabel,\n\t\ttone = 'plain'\n\t}: { count: string; label: string; tone?: 'plain' | 'bad' | 'warn' } = $props();\n\n\tconst tones = {\n\t\tplain: 'bg-primary text-primary-foreground',\n\t\tbad: 'bg-destructive-tint text-destructive ring-1 ring-destructive',\n\t\twarn: 'bg-warning-tint text-warning ring-1 ring-warning'\n\t};\n</script>\n\n<span\n\tclass={[\n\t\t'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs leading-none font-bold',\n\t\ttones[tone]\n\t]}\n>\n\t{count}<span class=\"sr-only\">&nbsp;{label}</span>\n</span>\n";
test('the former SectionBadge reports its count at the opening tag', () => {
	expect(lint(file, badge)).toContainEqual(
		expect.objectContaining({ rule: 'local/no-pills', line: 15 })
	);
});

test.each([
	[
		'no-pills',
		'<div class="rounded-full"><div>Waiting {count}</div></div>',
		'<div class="rounded-full"><div><Icon/></div></div>'
	],
	[
		'no-pills',
		'<button class="rounded-full px-4 py-1"><Icon/></button>',
		'<button role="switch" class="rounded-full p-2"><span/></button>'
	],
	[
		'no-pills',
		'<button class="rounded-full px-4 py-1" aria-label="3 waiting" />',
		'<button class="rounded-full w-8 h-8 px-2" aria-label="Add"><Icon/></button>'
	],
	[
		'no-pills',
		'<button class="rounded-full w-12 h-6" aria-label="3 waiting"><Icon/></button>',
		'<script>import {Button as AddButton} from "$lib/components/ui/button";</script><AddButton class="size-10 rounded-full p-2" aria-label="Add"><Plus /></AddButton>'
	],
	[
		'no-pills',
		'<span class="inline-flex text-xs" class:bg-muted={ok} class:px-2={ok} class:py-1={ok}>Pending</span>',
		'<span class="inline-flex text-xs" class:bg-muted={ok} class:px-2={!ok} class:py-1={!ok}>Pending</span>'
	],
	[
		'no-pills',
		'<span class={["inline-flex text-xs", ok && "bg-muted", {"px-2 py-1": other}]}>Pending</span>',
		'<span class={["inline-flex text-xs", ok && "bg-muted", {"px-2 py-1": !ok}]}>Pending</span>'
	],
	[
		'no-pills',
		'<span class={ok ? "inline-flex text-xs bg-muted" : ""} class:px-2={ok} class:py-1={ok}>Pending</span>',
		'<span class={ok ? "inline-flex text-xs bg-muted" : ""} class:px-2={!ok} class:py-1={!ok}>Pending</span>'
	],
	[
		'no-pills',
		'<span class="rounded-full px-2" />',
		'<button aria-label="Add" class="rounded-full p-2"><Icon /></button>'
	],
	[
		'no-pills',
		'<span class="rounded-full px-2">{n}</span>',
		'<span role="switch" class="rounded-full p-1"><span /></span>'
	],
	[
		'no-redundant-title',
		'<span class="truncate" title={name} aria-label={name}>{name}</span>',
		'<span class="truncate" title={name}>{name}</span>'
	],
	[
		'no-redundant-title',
		'<span title={value}>{value}</span>',
		'<span title={value}>{label}</span>'
	],
	[
		'no-redundant-title',
		'<button title={row.mode === "open" ? "Hide" : "Show"}>{row.mode === "open" ? "Hide" : "Show"}</button>',
		'<button title={row.mode === "open" ? "Hide" : "Show"}>{row.mode === "open" ? "Show" : "Hide"}</button>'
	],
	[
		'no-redundant-title',
		'<button title={mode === "open" ? "Hide" : "Show"}>{#if mode !== "open"}Show{:else}Hide{/if}</button>',
		'<button title={mode === "open" ? "Hide" : "Show"}>{#if mode !== "open"}Hide{:else}Show{/if}</button>'
	],
	[
		'no-redundant-title',
		'<button title={ready && row.open ? "Hide" : "Show"}>{!ready || !row.open ? "Show" : "Hide"}</button>',
		'<button title={ready && row.open ? "Hide" : "Show"}>{!ready || !row.open ? "Hide" : "Show"}</button>'
	],
	[
		'no-redundant-title',
		'<button title={row?.mode === "open" ? "Hide" : "Show"}>{row?.mode === "open" ? "Hide" : "Show"}</button>',
		'<button title={row?.mode === "open" ? "Hide" : "Show"}>{row?.mode === "open" ? "Show" : "Hide"}</button>'
	],
	[
		'no-redundant-title',
		'<button title={mode === "open" ? "Hide" : "Show"}>{"open" === mode ? "Hide" : "Other"}</button>',
		'<button title={mode === "open" ? "Hide" : "Show"}>{"open" === mode ? "Show" : "Hide"}</button>'
	],
	[
		'no-redundant-title',
		'<button title={ready && open ? "Hide" : "Show"}>{ready ? "Hide" : "Other"}</button>',
		'<button title={ready && open ? "Hide" : "Show"}>{!ready ? "Hide" : "Other"}</button>'
	],
	[
		'no-redundant-title',
		'<button title={open || ready ? "Hide" : "Show"}>{!ready ? "Show" : "Other"}</button>',
		'<button title={open || ready ? "Hide" : "Show"}>{ready ? "Show" : "Other"}</button>'
	],
	['no-redundant-title', '<button title="XML">XML</button>', '<button title="XML">CSV</button>'],
	[
		'no-redundant-title',
		'<button title={on ? "Hide" : "Show"}>{on ? "Hide" : "Show"}</button>',
		'<button title={on ? "Hide" : "Show"}>{on ? "Show" : "Hide"}</button>'
	],
	[
		'no-redundant-title',
		'<button title={on ? "Hide" : "Show"} aria-label={!on ? "Show" : "Close"} />',
		'<button title={on ? "Hide" : "Show"} aria-label={!on ? "Hide" : "Show"} />'
	],
	[
		'no-redundant-title',
		'<button title={row.on ? "Hide" : "Show"}>{#if row.on}Hide{:else}Open{/if}</button>',
		'<button title={row.on ? "Hide" : "Show"}>{#if row.on}Show{:else}Hide{/if}</button>'
	],
	[
		'no-redundant-title',
		'<button title="Export XML" aria-label="Export XML">Go</button>',
		'<button title="Export" aria-label="Export X">Go</button>'
	],
	[
		'no-redundant-title',
		'<span title="Save {name}">Save {name}</span>',
		'<span title="Save {name}">Save {other}</span>'
	],
	[
		'no-redundant-title',
		'<button title="Save {name}" aria-label="Save {name}">Save</button>',
		'<span class="truncate" title="Save {name}">Save {name}</span>'
	],
	[
		'no-pills',
		'<script>import {Badge as Item} from "$lib/components/ui/badge";</script><Item />',
		'<BadgeCheck />'
	],
	['no-pills', '<div class="status-badge">Paid</div>', '<div class="pillars">Paid</div>'],
	[
		'no-pills',
		'<button class="rounded-full px-2">Cleared</button>',
		'<button class="size-10 rounded-full"><Icon/></button>'
	],
	[
		'no-pills',
		'<span class="inline-flex bg-warning/10 px-2 py-0.5 text-xs">{count}</span>',
		'<span class={ok ? "inline-flex bg-muted text-xs":"px-2 py-1"}>{count}</span>'
	],
	[
		'no-pills',
		'<script>const s=cn("rounded-full","px-2")</script><span class={s}>{status}</span>',
		'<div role="progressbar" class="rounded-full"><div /></div>'
	],
	[
		'no-pills',
		'<span class:rounded-full={ok}><strong>{n}</strong></span>',
		'<RadioGroup.Item class="rounded-full"><span class="rounded-full" /></RadioGroup.Item>'
	],
	[
		'no-ui-prose',
		'<script>import {Title as Heading} from "$lib/components/ui/dialog";</script><Heading>Accounts</Heading><p>Choose an account.</p>',
		'<script>import {Title as Heading} from "$lib/components/ui/dialog";</script><Heading>Accounts</Heading><p>{account.name}</p>'
	],
	[
		'no-ui-prose',
		'<AlertDialog.Description>Choose a file.</AlertDialog.Description>',
		'<AlertDialog.Content><dl><dt>Amount</dt><dd>{amount}</dd></dl></AlertDialog.Content>'
	],
	[
		'no-ui-prose',
		'<AlertDialog.Content><AlertDialog.Description>Choose a file.</AlertDialog.Description><AlertDialog.Cancel/><AlertDialog.Content><AlertDialog.Action/></AlertDialog.Content></AlertDialog.Content>',
		'<script>import * as Confirm from "$lib/components/ui/alert-dialog";</script><Confirm.Content><Confirm.Title>Delete Transaction</Confirm.Title><Confirm.Cancel/><Confirm.Action>Delete permanently</Confirm.Action></Confirm.Content>'
	],
	[
		'no-ui-prose',
		'<Dialog.Content><Dialog.Title>Delete Account</Dialog.Title><Dialog.Description>Choose an account.</Dialog.Description><Menu.Item variant="destructive"/></Dialog.Content>',
		'<Dialog.Header><Dialog.Title>Move date</Dialog.Title></Dialog.Header><dl><dt>Removed assignments</dt><dd>{total}</dd></dl><Dialog.Footer><Button>Cancel</Button><Button onclick={move}>Move</Button></Dialog.Footer>'
	],
	[
		'no-ui-prose',
		'<p class="text-muted-foreground">Choose an account. Start here.</p>',
		'<p>Transactions: {count} → 0</p>'
	],
	[
		'no-ui-prose',
		'<h1>Export</h1><p>Choose the file type below</p>',
		'<h1>Export</h1><button>Download CSV</button>'
	],
	[
		'no-ui-prose',
		'<Card.Title>Accounts</Card.Title><div>All your <strong>accounts</strong> in one place</div>',
		'<Card.Title>Accounts</Card.Title><div>Available to spend {total}</div>'
	],
	[
		'no-ui-prose',
		'<h1>Spending</h1>{#if open}<small>Where your money goes</small>{/if}',
		'<h1>Spending</h1><small>Last saved totals</small>'
	],
	[
		'no-ui-prose',
		'<span class:text-muted-foreground={quiet}>An overview of recent activity</span>',
		'<span class="text-muted-foreground">Starting balance not confirmed</span>'
	],
	[
		'no-ui-prose',
		'<p>{ready ? "Select an account to continue" : "Loading…"}</p>',
		'<p role="alert">Account: Required</p>'
	],
	[
		'no-ui-prose',
		'<div>Use the filters to narrow the results.</div>',
		'<Button><span>Use the filters to narrow the results</span></Button>'
	],
	['no-ui-prose', '<small>Pick a date.</small>', '<small>Date: {start}–{end}</small>'],
	[
		'no-ui-prose',
		'<p>Choose between your accounts to get started.</p>',
		'<p>Transactions: 1–3</p>'
	],
	[
		'no-ui-prose',
		'<p>Choose between accounts and categories to continue.</p>',
		'<p>Amount: $1.00–$10.00</p>'
	],
	[
		'no-ui-prose',
		'<p>Choose between {firstAccount} and {secondAccount}.</p>',
		'<p>Amount: {formatCents(min)}–{formatCents(max)}</p>'
	],
	['no-ui-prose', '<p>Review your budget before the due date.</p>', '<p>Date: up to {dueDate}</p>'],
	['no-ui-prose', '<p>Add a memo before the import date.</p>', '<p>Date: from {importDate}</p>'],
	[
		'no-ui-prose',
		'<p>Choose between {firstAccount} and {secondAccount} to continue.</p>',
		'<p>Amount: {min}–{max}</p>'
	],
	['no-ui-prose', '<p>Enter the amount to continue.</p>', '<p>Invalid amount: above $0.00</p>'],
	[
		'no-ui-prose',
		'<label>Date</label><p>Enter a date to continue.</p>',
		'<label>Date</label><p>Date: from {cutoverDate}</p>'
	],
	['no-ui-prose', '<p>Pick a date before you start.</p>', '<p>Invalid date</p>'],
	['no-ui-prose', '<p>Review categories before changing the date.</p>', '<p>Date: Required</p>'],
	['no-ui-prose', '<p>Save after picking a date.</p>', '<button>Save</button>'],
	[
		'no-ui-prose',
		'<span>Tap a row to edit it</span>',
		'<p><a href={link}>Choose an account</a></p>'
	],
	[
		'no-ui-prose',
		'<p>Choose an account</p>',
		'<h1>Accounts</h1><p class="text-muted-foreground">Current balance: {amount}</p>'
	],
	[
		'no-ui-prose',
		'<h1>Activity</h1><p>A breakdown of recent transactions</p>',
		'<h1>Activity</h1><span>Start date</span>'
	],
	[
		'no-ui-prose',
		'<h1>Accounts</h1><p>Everything you need to manage accounts</p>',
		'<h1>Delete</h1><p>Transactions: {count}</p>'
	],
	['no-ui-prose', '<p>Enter an amount.</p>', '<p>Format: 120.00, 100+20, +5</p>'],
	[
		'no-ui-prose',
		'<label>Amount</label><p>Enter an amount.</p>',
		'<label>Amount</label><p>Invalid amount</p>'
	],
	[
		'no-ui-prose',
		'<section>Choose an account to start.</section>',
		'<section><button>Choose an account</button></section>'
	],
	[
		'no-ui-prose',
		'<aside>Choose an account before you start.</aside>',
		'<aside role="alert">Save failed</aside>'
	],
	[
		'no-ui-prose',
		'<h1>Budget</h1><p>Your positive balances at a glance</p>',
		'<label>Amount</label><p>Minimum: $0.01</p>'
	],
	[
		'no-ui-prose',
		'<h1>Totals</h1><p>Shows monthly totals for all Categories</p>',
		'<p class="text-muted-foreground">Net balance {total}</p>'
	],
	[
		'no-ui-prose',
		'<script>import {Title} from "$lib/components/ui/dialog";</script><Title>Options</Title><p>Choose one of these</p>',
		'<p>{waiting}</p>'
	],
	[
		'no-ui-prose',
		'<Label>Payee</Label><small>Type a name.</small>',
		'<p role="alert">Save failed</p>'
	],
	[
		'no-ui-prose',
		'<p>{#if ready}Enter amounts to see what’s left.{:else}{amount}{/if}</p>',
		'<p class="text-muted-foreground">Limit: {limit} Categories</p>'
	],
	['no-ui-prose', '<p role="status">No Accounts yet.</p>', '<p role="status">0 matches</p>'],
	[
		'no-ui-prose',
		'<p>It has no Categories.</p>',
		'<Dialog.Content><Dialog.Title>Delete {name}</Dialog.Title><p>Categories: 0</p><Button variant="destructive">Delete permanently</Button></Dialog.Content>'
	],
	[
		'no-ui-prose',
		'<span>Here is your budget. Start here.</span>',
		'<span class="text-muted-foreground">$10.00</span>'
	],
	[
		'no-redundant-title',
		'<button title=" Save. ">Save</button>',
		'<button title="Save all">Save</button>'
	],
	[
		'no-redundant-title',
		'<Checkbox aria-label="Select all {rows.length} shown" title="Select all shown"/>',
		'<span class="truncate" title={name}>{name}</span>'
	],
	['ui-primitives', '<select><option>A</option></select>', '<SelectField />'],
	['ui-primitives', '<div class="overflow-y-auto"/>', '<ScrollArea class="overflow-hidden"/>'],
	[
		'ui-primitives',
		'<div class={["flex",wide&&"overflow-x-auto"]}/>',
		'<span>overflow-auto</span>'
	],
	[
		'ui-primitives',
		'<div class={`p-1 ${wide?"flex":""} sm:overflow-scroll`}/>',
		'<div title="overflow-scroll"></div>'
	],
	['ui-primitives', '<div class:overflow-auto={wide}/>', '<div class="overflow-hidden"/>'],
	[
		'ui-primitives',
		'<script>const rows=cn("flex","overflow-y-auto")</script><div class={rows}/>',
		'<script>const hint="Avoid overflow-auto here."</script><p>{hint}</p>'
	]
])('%s detects %s', (id, invalid, valid) => {
	expect(rules(invalid)).toContain('local/' + id);
	expect(rules(valid)).not.toContain('local/' + id);
});
const dialog = (parts: string) =>
	`<script>import * as Dialog from "$lib/components/ui/dialog";import * as AlertDialog from "$lib/components/ui/alert-dialog";</script>${parts}`;

test.each([
	['a warning', '<p class="text-warning">Removed bank Transactions stay here.</p>'],
	['a destructive note', '<p class="text-destructive">Its history moves, permanently.</p>'],
	['an alert', '<p role="alert">Enter an amount greater than zero.</p>'],
	['a status', '<p role="status">Reconciled. The balances matched.</p>'],
	['a disclosure', '<details><summary>More</summary>The bank removed it.</details>'],
	[
		'a confirmation',
		dialog(
			'<AlertDialog.Content><AlertDialog.Title>Delete Transaction</AlertDialog.Title><p>This permanently deletes it.</p><AlertDialog.Cancel>Cancel</AlertDialog.Cancel><AlertDialog.Action>Delete</AlertDialog.Action></AlertDialog.Content>'
		)
	],
	[
		'a question as a title',
		dialog('<Dialog.Header><Dialog.Title>Move date?</Dialog.Title></Dialog.Header>')
	],
	['a button that talks', '<button>Keep your version</button>'],
	['a placeholder', '<input placeholder="Looking up the Category. Wait" />'],
	['a title attribute', '<span title="Ask your bank">{name}</span>'],
	['an expression', "<p>{failed ? 'Save failed. Try again' : total}</p>"],
	['a contraction', '<p>Accounts won’t sync</p>'],
	['the app as narrator', '<p>Budge checks banks daily</p>'],
	['an example', '<label>Amount such as 12.50</label>'],
	['a hint prop', '<OptInChoice label="Remember" hint={detail} />'],
	['a description prop', '<Panel description="Bank Accounts" />']
])('prose fails lint in %s', (_, source) => {
	expect(rules(source)).toContain('local/no-ui-prose');
});

test.each([
	'<h1>Budge</h1>',
	'<span>Ready to Assign</span>',
	'<button>Add Category Group</button>',
	'<button aria-label="Close. Your changes stay">{icon}</button>',
	'<input aria-label="Amount" placeholder="0.00" />',
	'<p>Format: 120.00, 100+20, +5</p>',
	'<p>{from} → {to} {amount}</p>',
	'<dl><dt>Bank status</dt><dd>Removed</dd></dl>',
	'<p role="alert">Invalid amount</p>',
	'<p role="status">Loading…</p>'
])('labels, values and actions pass lint: %s', (source) => {
	expect(rules(source).filter((rule) => rule.startsWith('local/'))).toEqual([]);
});

test.each([
	...[2, 3, 4, 5, 6].map((level) => `<h${String(level)}>Export</h${String(level)}>`),
	...[2, 3, 4, 5, 6].flatMap((level) => [
		`<svelte:element this="h${String(level)}">Export</svelte:element>`,
		`<svelte:element this={'h${String(level)}'}>Export</svelte:element>`
	]),
	"<svelte:element this={nested ? 'h3' : 'h1'}>Export</svelte:element>",
	"<script>const tag = 'h2';</script><svelte:element this={tag}>Export</svelte:element>",
	'<svelte:element this="div" role="heading">Export</svelte:element>',
	'<div role="heading" aria-level="2">Export</div>',
	dialog('<Dialog.Description>{amount}</Dialog.Description>'),
	dialog('<AlertDialog.Description>{amount}</AlertDialog.Description>'),
	'<Card.Description>{amount}</Card.Description>',
	'<Select.GroupHeading>Bills</Select.GroupHeading>',
	'<Select.Label>Bills</Select.Label>',
	'<Command.Group heading="Bills"><Command.Item /></Command.Group>',
	'<DropdownMenu.Label>Actions</DropdownMenu.Label>',
	'<ContextMenu.GroupHeading>Actions</ContextMenu.GroupHeading>',
	'<script>import {Description as Help} from "$lib/components/ui/dialog";</script><Help>{amount}</Help>',
	'<script>import * as Menu from "$lib/components/ui/dropdown-menu";</script><Menu.Label>Actions</Menu.Label>',
	'<script>import {SelectGroupHeading as Name} from "$lib/components/ui/select";</script><Name>Bills</Name>',
	'<script>import Note from "$lib/components/ui/dialog/dialog-description.svelte";</script><Note>{amount}</Note>'
])('a second heading fails lint: %s', (source) => {
	expect(rules(source)).toContain('local/no-subheadings');
});

test.each([
	'<h1>Settings</h1>',
	'<svelte:element this="h1">Settings</svelte:element>',
	"<svelte:element this={href ? 'a' : 'button'}>Settings</svelte:element>",
	'<fieldset><legend>Theme</legend><button>Dark</button></fieldset>',
	'<section aria-label="Hidden"><button aria-expanded={open}>Hidden</button></section>',
	dialog('<Dialog.Title>Rename Payee</Dialog.Title>'),
	'<Label for="date">Date</Label>',
	'<Command.Group label="Bills"><Command.Item /></Command.Group>'
])('one title with labelled regions passes lint: %s', (source) => {
	expect(rules(source)).not.toContain('local/no-subheadings');
});

test.each([
	[
		'no-restyle',
		'<script>import {Button as Action} from "$lib/components/ui/button";</script><Action class="bg-red-500">Save</Action>'
	],
	['no-raw-colors', '<p class="bg-red-500"/>'],
	['no-arbitrary-values', '<div class="w-[37px]"/>'],
	['no-inline-styles', '<p style="color:red"/>'],
	['no-unknown-classes', '<p class="definitely-invalid"/>'],
	[
		'require-static-classes',
		'<script>import { Button } from "$lib/components/ui/button";</script><Button class={getDynamicClass()}>Save</Button>'
	]
])('shadcn/%s applies the installed theme contract', (id, invalid) => {
	expect(rules(invalid)).toContain('shadcn/' + id);
	expect(rules('<p class="text-muted-foreground">Total</p>')).not.toContain('shadcn/' + id);
});
test('generated primitives still enforce UI policy', () => {
	const findings = rules(
		'<span style="color:red" class="rounded-full">No Accounts yet</span>',
		'src/lib/components/ui/separator/separator.svelte'
	);
	expect(findings).toContain('local/no-pills');
	expect(findings).toContain('local/no-ui-prose');
	expect(findings).not.toContain('shadcn/no-inline-styles');
});
test.each([
	'dropdown-menu/dropdown-menu-content',
	'dropdown-menu/dropdown-menu-sub-content',
	'context-menu/context-menu-content',
	'popover/popover-content',
	'select/select-content'
])('only opening animations are allowed on %s', (name) => {
	const path = 'src/lib/components/ui/' + name + '.svelte';
	const closed = '<Content class={cn("data-closed:zoom-out-95",className)}/>';
	expect(rules(closed, path)).toContain('local/popup-exit');
	expect(rules('<Content class="data-open:animate-in"/>', path)).not.toContain('local/popup-exit');
	expect(rules(closed, 'src/lib/components/ui/dialog/dialog-content.svelte')).not.toContain(
		'local/popup-exit'
	);
});
const approval =
	'oxlint-disable-next-line local/no-ui-prose -- bank wording; expires 2999-01-01; approved by Owner';
test.each([
	'oxlint-disable',
	'oxlint-disable-next-line',
	'oxlint local/no-ui-prose: off',
	approval.replace('-next-line', ''),
	approval.replace('-next-line', '-line'),
	approval.replace('local/no-ui-prose', 'local/no-pills, local/no-ui-prose'),
	approval.replace('2999', '2020'),
	approval.replace('2999-01-01', '2999-02-30'),
	approval.replace(' -- bank wording', ''),
	approval.split(';')[0] ?? '',
	approval.replace('no-ui-prose', 'exception-terms')
])('enforces exception terms even for %s', (comment) => {
	expect(rules(`<!-- ${comment} -->\n<p>No Accounts yet</p>`)).toContain('local/exception-terms');
	expect(rules(`// ${comment}\nfoo();`, 'src/example.ts')).toContain('local/exception-terms');
});
test('an approved exception covers just the next line and rule', () => {
	const findings = rules(
		`<!-- ${approval} -->\n<p class="rounded-full">No Accounts yet</p>\n<p>No Transactions yet.</p>`
	);
	expect(findings.filter((id) => id === 'local/no-ui-prose')).toHaveLength(1);
	expect(findings).toContain('local/no-pills');
	expect(findings).not.toContain('local/exception-terms');
});

test.each([
	[
		'require-each-key',
		'{#each rows as row}{row}{/each}',
		'{#each rows as row (row.id)}{row}{/each}'
	],
	[
		'valid-each-key',
		'{#each rows as row (constant)}{row}{/each}',
		'{#each rows as row (row.id)}{row}{/each}'
	],
	['no-at-html-tags', '{@html html}', '{html}'],
	['no-at-debug-tags', '{@debug rows}', '{rows}'],
	['no-inspect', '<script>$inspect(value)</script>', '<script>const x=$state(0)</script>'],
	[
		'no-navigation-without-resolve',
		'<a href="/bank">Bank</a>',
		'<a href={resolve("/bank")}>Bank</a>'
	],
	[
		'no-navigation-without-resolve',
		'<script>goto("/bank")</script>',
		'<script>goto(resolve("/bank"))</script>'
	],
	['no-raw-special-elements', '<window/>', '<svelte:window/>'],
	[
		'no-dom-manipulating',
		'<script>let el;el.innerHTML="text"</script><div bind:this={el}/>',
		'<div>{value}</div>'
	],
	['no-object-in-text-mustaches', '<p>{{foo:1}}</p>', '<Input value={{foo:1}}/>'],
	[
		'no-not-function-handler',
		'<button onclick={false}>Add</button>',
		'<button onclick={add}>Add</button>'
	],
	[
		'no-svelte-internal',
		'<script>import { a } from "svelte/internal"</script>',
		'<script>import {tick} from "svelte"</script>'
	],
	[
		'no-store-async',
		'<script>const s=writable(0,async()=>1)</script>',
		'<script>const s=writable(0)</script>'
	],
	[
		'require-store-reactive-access',
		'<script>const count=writable(0)</script>{count}',
		'<script>const count=writable(0)</script>{$count}'
	],
	[
		'require-store-reactive-access',
		'<script>import {writable as makeStore} from "svelte/store";const active=makeStore(false)</script>{active}',
		'<script lang="ts">import {writable} from "svelte/store";const count=writable(0);function increment(count:number){return count+1}</script><p>{$count} {increment(2)}</p>'
	],
	[
		'require-store-reactive-access',
		'<script>import {readable} from "svelte/store";const active=readable(false)</script><div class:hidden={active}/>',
		'<script>import {writable} from "svelte/store";const active=writable(false)</script>{#each rows as {active,id} (id)}<div class:hidden={active}>{active}</div>{/each}'
	],
	[
		'require-store-reactive-access',
		'<script>import * as stores from "svelte/store";const name=stores.writable("")</script><input bind:value={name}/>',
		'<script>import {writable} from "svelte/store";const name=writable("")</script><Editor value={name}/>'
	],
	[
		'require-store-reactive-access',
		'<script>import {derived as map} from "svelte/store";const count=map(rows, r=>r.length);if(count) save()</script>',
		'<script>import {writable} from "./helpers";const count=writable(1)</script>{count}'
	],
	[
		'require-store-reactive-access',
		'<script>import {writable} from "svelte/store";const color=writable("red")</script><div style:color/>',
		'<script>import {writable} from "svelte/store";const color=writable("red")</script><div style:color={$color}/>'
	],
	[
		'require-event-dispatcher-types',
		'<script>const d=createEventDispatcher()</script>',
		'<script lang="ts">const d=createEventDispatcher<{event:number}>()</script>'
	],
	[
		'no-unnecessary-state-wrap',
		'<script>let m=$state(new SvelteMap())</script>',
		'<script>let m=new SvelteMap()</script>'
	],
	[
		'prefer-svelte-reactivity',
		'<script>const m=new Map();m.set(0,1)</script>',
		'<script>const m=new SvelteMap();m.set(0,1)</script>'
	],
	[
		'no-unused-props',
		'<script lang="ts">let {x}:{x:string;y:string}=$props()</script>',
		'<script lang="ts">let {x}:{x:string}=$props()</script>'
	],
	['no-useless-mustaches', '<p>{"Save"}</p>', '<p>Save</p>'],
	[
		'no-useless-children-snippet',
		'<Panel>{#snippet children()}Hello{/snippet}</Panel>',
		'<Panel>Hello</Panel>'
	],
	['no-unknown-style-directive-property', '<p style:typo={a}/>', '<p style:--token={a}/>'],
	['no-dupe-style-properties', '<p style="color:red;color:blue"/>', '<p style="color:red"/>'],
	[
		'no-shorthand-style-property-overrides',
		'<p style="margin-left:2px;margin:1px"/>',
		'<p style="margin:1px;margin-left:2px"/>'
	],
	['no-dupe-else-if-blocks', '{#if a}a{:else if a}b{/if}', '{#if a}a{:else if b}b{/if}'],
	['no-dupe-use-directives', '<div use:act use:act/>', '<div use:act/>'],
	['no-dupe-on-directives', '<button on:click={a} on:click={b}/>', '<button on:click={a}/>'],
	[
		'no-unused-svelte-ignore',
		'<!-- svelte-ignore a11y_autofocus --><input/>',
		'<!-- svelte-ignore a11y_autofocus --><input autofocus/>'
	],
	[
		'no-unused-svelte-ignore',
		'<!-- svelte-ignore a11y_autofocus -->\n<div/>\n<input autofocus/>',
		'<!-- svelte-ignore a11y_autofocus -->\n<input autofocus/>\n<input autofocus/>'
	],
	[
		'no-unused-svelte-ignore',
		'<!-- svelte-ignore a11y_autofocus --><input/><!-- svelte-ignore a11y_autofocus --><input autofocus/>',
		'<!-- svelte-ignore a11y_autofocus --><div><input autofocus/><!-- svelte-ignore a11y_autofocus --><input autofocus/></div>'
	],
	[
		'no-export-load-in-svelte-module-in-kit-pages',
		'<script module>export const load=()=>1</script>',
		'<script module>export const value=1</script>'
	],
	[
		'valid-prop-names-in-kit-pages',
		'<script>let {bad}=$props()</script>',
		'<script>let {data}=$props()</script>'
	]
])('svelte/%s detects %s', (id, invalid, valid) => {
	const path = 'src/routes/+page.svelte';
	expect(rules(invalid, path)).toContain('svelte/' + id);
	expect(rules(valid, path)).not.toContain('svelte/' + id);
});

test('markup checks nested ternary branches independently of scripts and sibling expressions', () => {
	const source = `<script>const label = busy ? (saving ? "Saving" : "Loading") : "Save";</script>
<button aria-label={busy ? (saving ? "Saving" : "Loading") : "Save"}>{label}</button>
<button onclick={() => update(busy ? wait : ready ? save : reset)}>Save</button>
<button disabled={busy ? locked : false}>{ready ? "Save" : "Reset"}</button>`;
	expect(
		lint(file, source)
			.filter((d) => d.rule === 'no-nested-ternary')
			.map((d) => d.line)
	).toEqual([2, 3]);
});

test('rune modules detect debug calls without rejecting inspect methods', () => {
	expect(rules('$inspect(x); obj.inspect(x);', 'src/state.svelte.ts')).toEqual([
		'svelte/no-inspect'
	]);
});
