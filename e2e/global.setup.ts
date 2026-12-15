import { setUpClerkTesting } from '../scripts/local/clerk';
import { loadCredentials } from '../scripts/local/credentials';

export default async function globalSetup() {
	const launch = Number(process.env.E2E_TESTS_START);
	if (launch) console.log('phase', 'runner-and-preview', Date.now() - launch);
	const start = performance.now();
	const credentials = loadCredentials(process.cwd());
	await setUpClerkTesting(credentials.PUBLIC_CLERK_PUBLISHABLE_KEY);
	if (launch) console.log('phase', 'clerk', Math.round(performance.now() - start));
}
