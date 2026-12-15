Read the relevant engineering principles before design, tests, and final review.
Audit changed tests with test-audit. Review the diff locally and run /correct.
Get the owner's approval for lint exceptions. Only the owner may access production.
Keep Clerk invite-only with email enabled. Protect credentials, sessions, browser artifacts, and financial data.
Run bun run test:e2e:local with a separate test user. Never reset the owner's backend.
Use a PR for features. Reviewed docs, tooling, CI, and small fixes may go to main.
After green CI, request @coderabbitai review. Retry skipped reviews. Answer all findings.
Push fixes together and request one incremental review. Merge only with green CI and approval of the latest commit.

## CI time budget

Rerun all jobs once, then optimize or shard. Report before and after times. Get owner approval before changing the budget job, raising limits, or weakening, skipping, or deleting tests.
