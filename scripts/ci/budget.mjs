import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

const { GITHUB_STEP_SUMMARY, GITHUB_RUN_ID, CAPACITY, JOURNEYS } = process.env;
const lanes = { qfx: 12, csv: 12, 'cutover-bulk': 8 };
const shards = Array.from({ length: 10 }, (_, i) => i + 1);
const expected = [
	'fast',
	'types',
	'unit-core',
	'unit-ssr-build',
	'gitleaks',
	...Object.keys(lanes).map((lane) => 'capacity (' + lane + ')'),
	...shards.map((id) => 'e2e (' + id + ')')
];

function fail(message) {
	console.error('::error title=CI budget::' + message);
	process.exitCode = 1;
}

const jobs = JSON.parse(readFileSync('jobs.json', 'utf8'))
	.flatMap((page) => page.jobs)
	.filter((job) => job.name !== 'budget');
if (jobs.length !== expected.length) fail('Unexpected job count.');
const summary = ['| Job | Seconds | Limit |', '|---|---:|---:|'];
const start = Date.parse(readFileSync('started.txt', 'utf8').trim());
if (!Number.isFinite(start)) fail('Missing workflow start.');
let end = start;

function measure(name, seconds, limit) {
	summary.push(`| ${name} | ${seconds} | ${limit} |`);
	if (seconds > limit) fail(`${name} took ${seconds} s, over ${limit} s.`);
}

for (const name of expected) {
	const matching = jobs.filter((job) => job.name === name);
	const job = matching[0];
	const from = Date.parse(job?.started_at);
	const to = Date.parse(job?.completed_at);
	if (
		matching.length !== 1 ||
		job.status !== 'completed' ||
		job.conclusion !== 'success' ||
		!Number.isFinite(from) ||
		!Number.isFinite(to) ||
		from < start ||
		to < from
	) {
		fail('Missing, repeated, unsuccessful or invalid job: ' + name);
		continue;
	}
	measure(name, (to - from) / 1000, name === 'fast' ? 10 : 90);
	end = Math.max(end, to);
}
measure('Workflow start through last required job', (end - start) / 1000, 90);
appendFileSync(GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');

const capacity = JSON.parse(CAPACITY);
for (const [name, count] of Object.entries(lanes))
	if (capacity[name] !== String(count)) fail('Incomplete capacity receipts: ' + name);

function collect() {
	const reports = JSON.parse(JOURNEYS);
	const durations = new Map();
	let inventory;
	for (const id of shards) {
		if (!reports['shard' + id]) return fail('Missing journey shard ' + id);
		const { all, passed } = JSON.parse(reports['shard' + id]);
		inventory ??= all;
		if (!passed.length || JSON.stringify(inventory) !== JSON.stringify(all))
			return fail('Inconsistent journey lists.');
		for (const [name, ms] of passed) {
			if (
				!/^[\w-]+\/[\w-]+$/.test(name) ||
				durations.has(name) ||
				!Number.isSafeInteger(ms) ||
				ms < 1
			)
				return fail('Invalid or duplicate journey receipt.');
			durations.set(name, ms);
		}
	}
	if (JSON.stringify(inventory.sort()) !== JSON.stringify([...durations.keys()].sort()))
		return fail('Incomplete journey coverage.');
	writeFileSync('journey-times.json', JSON.stringify(Object.fromEntries(durations)));
}
collect();
if (process.exitCode)
	console.error(
		`Rerun all jobs once: gh run rerun ${GITHUB_RUN_ID}. If the budget fails again, optimize or shard. Raising limits or weakening tests requires owner approval.`
	);
