import { cronJobs } from 'convex/server';

import { internal } from './_generated/api';

const crons = cronJobs();

crons.cron(
	'expire assignment receipts',
	'41 3 * * *',
	internal.agent.functions.clearExpiredRequests,
	{}
);

crons.cron(
	'sync every Bank Connection in case a webhook was lost',
	'17 9 * * *',
	internal.bank.functions.syncAll,
	{}
);

export default crons;
