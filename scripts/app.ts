import type { Verb } from './app/verb';
import { redact } from './local/redaction';

const VERBS: Record<string, () => Promise<Verb>> = {
	doctor: async () => (await import('./app/doctor')).doctor,
	up: async () => (await import('./app/up')).up,
	down: async () => (await import('./app/down')).down,
	login: async () => (await import('./app/login')).login,
	reset: async () => (await import('./app/reset')).reset,
	seed: async () => (await import('./app/seed')).seed,
	verify: async () => (await import('./app/verify')).verify
};

async function listVerbs() {
	console.log('usage: bun run app <verb> [--help]\n');
	const width = Math.max(...Object.keys(VERBS).map((name) => name.length));
	for (const [name, load] of Object.entries(VERBS)) {
		const { summary } = await load();
		console.log(`  ${name.padEnd(width)}  ${summary}`);
	}
}

function describe(verb: Verb) {
	console.log(`usage: ${verb.usage}\n\n${verb.summary}\n${verb.details}`);
}

const [name, ...args] = process.argv.slice(2);
const load = name === undefined ? undefined : VERBS[name];

if (name === undefined || name === '--help' || name === '-h') {
	await listVerbs();
} else if (load === undefined) {
	console.error(`app: unknown verb ${name}.\n`);
	await listVerbs();
	process.exitCode = 1;
} else if (args.includes('--help') || args.includes('-h')) {
	describe(await load());
} else {
	await Promise.resolve()
		.then(load)
		.then((verb) => verb.run(args))
		.catch((error: unknown) => {
			console.error(`app: ${redact(error instanceof Error ? error.message : String(error))}`);
			process.exitCode = 1;
		});
}
