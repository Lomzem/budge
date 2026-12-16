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

## Rule enforcement

| Rule                                                                                                                                            | Enforcer                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Read relevant engineering principles before design, tests, and final review                                                                     | PR / human review                                                                                                                                |
| Audit changed tests with `test-audit`, review diff locally, and run `/correct`                                                                  | PR / human review                                                                                                                                |
| Single owner for budget mutations (`src/lib/budget.svelte.ts`)                                                                                  | `local/budget-mutation-owner` in `oxlint.config.ts` (`bun run lint:syntax`, `scripts/lint/rules.test.ts`)                                        |
| Single owner for transaction/derived/monthly-total writes                                                                                       | `local/owned-writes`, `local/derived-imports` in `oxlint.config.ts` and `scripts/lint/convex-typed-lint.ts`                                      |
| Shared unscoped shell queries via `getShellQueries()`                                                                                           | `local/shell-queries` in `oxlint.config.ts`                                                                                                      |
| Get owner approval for lint exceptions                                                                                                          | `local/exception-terms` in `scripts/lint/rules/svelte.mjs` (`GUARDED_RULES`) + PR review                                                         |
| Only the owner may access production                                                                                                            | `requireOwner` in `convex/lib/owner.ts` + owner-only deployment credentials                                                                      |
| Keep Clerk invite-only with email enabled                                                                                                       | `testUserProblem` in `scripts/local/credentials.ts` + Clerk dashboard config                                                                     |
| Protect credentials, sessions, browser artifacts, and financial data                                                                            | `gitleaks` CI job (`.github/workflows/ci.yml`), `scripts/local/redaction.ts`, `scripts/local/redacted-log.test.ts`                               |
| Run `bun run test:e2e:local` with a separate test user; never reset the owner's backend                                                         | `e2e/run-local.ts` owner-subject guard, `scripts/local/test-reset.ts` (`scripts/local/test-reset.test.ts`), `scripts/local/test-backend.test.ts` |
| Use a PR for features; reviewed docs, tooling, CI, and small fixes may go to `main`                                                             | GitHub branch workflow / human review                                                                                                            |
| After green CI, request `@coderabbitai` review; retry skipped reviews; answer all findings; merge only with green CI and latest-commit approval | GitHub PR checks and human review                                                                                                                |
| CI time budget: rerun once, optimize or shard, report before/after, owner approval before budget/test relaxations                               | `budget` CI job (`scripts/ci/budget.mjs`) + PR / human review                                                                                    |
