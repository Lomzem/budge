# Budge verification map

Read this index before driving; use each matching file as the recipe. This is the maintained source for user journeys across the whole app, including specified paths whose UI or preconditions are not yet available. Coverage means mapped, not executed: record the run status separately.

## Baseline preconditions

Follow [Launch and Doctor](../SKILL.md): own this checkout's instance, authenticate with the printed Playwright storage state, seed `budget-with-accounts`, and require the Budget heading plus populated Categories. Use the printed app URL. Seed data is invented and relative to today's date; do not hardcode seed balances or months. `empty-budget` is reserved for first-use checks. `bank-sync` adds held bank Accounts, changed and removed Bank Rows, and Bank Connections needing a reconnect or consent renewal; Accounts, Bank changes and Plaid use it.

## Driving conventions

Run a feature's journeys with `bun run app verify <feature>/<key>` (see [Journeys](../SKILL.md#journeys)); each feature file lists them at the top of its Driving section, and the manual recipes below them cover what they leave out. Recipes use `page` from an authenticated Playwright context and `expect` from `@playwright/test`. Start each independent mutation recipe from a fresh seed unless stated otherwise; reseeding destroys this instance's previous changes. Use roles, names, labels, and test IDs. Open Account routes through the sidebar's `navigation` named `Sections and Accounts`; at 320 px use the bottom `navigation` named `Sections` (exact), whose `Transactions` link leads to the all-accounts register and each Account. Never share this checkout's seeded data with another driver.

Every picker is a shadcn-svelte Select: a `combobox` button labeled like the old field, whose text is the chosen option. Category pickers (the dialog's `Category or Transfer` and split-line Categories, and each register row's Category) are the searchable `CategoryPicker` instead: a `button` that opens a Popover holding a `combobox` named `Search Categories` (or `Search Categories and Transfers`) over a `listbox` whose Transfer choices sit in the group `Transfer to or from`; typing on the closed button opens it with that text searched, and Enter picks the highlighted option. Pick with `choose(field, name)` from `e2e/journeys/journey.ts` (click, then the `option` in the `listbox`); read the offered options with `choicesOf(field)`. `selectOption` and `option:checked` no longer apply. Scrolling regions (Select and menu lists, dialog bodies, the sidebar, the Budget side panel, the Needs-you row, tables) are shadcn-svelte ScrollAreas: wheel or keyboard scrolls them, and the scrollbar shows on hover.

## Proof and skip reporting

A journey description lists only what that journey asserts; label one-off or manual checks separately as `Not in the journey:` or `Manual drive:`.

`bun run app verify` captures this for each journey step. For manual recipes, capture action and result screenshots plus `await page.locator('body').ariaSnapshot()`. Save under a unique `test-results/verify-budge/<run>/` directory. Require persistence and side effects through another user-facing view for mutations. Record each sub-feature ID and entry point as passed, failed, or blocked with the exact unmet precondition. Verifying one entry point leaves other entry points unverified. Cleanup runs after failures too and preserves evidence; the skill owns the lifecycle and proof rules.

## Features

| Feature map                         | User-facing coverage                                                                         |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| [Budget](budget.md)                 | Assigned, Ready to Assign, month navigation, desktop/mobile entry                            |
| [Inspector](inspector.md)           | Inspect, From/To move, Cover, manage a Category, keyboard and phone                          |
| [Targets](targets.md)               | Monthly, By date, repeat, Assign, Upcoming                                                   |
| [Categories](categories.md)         | Manage Categories and Groups on Budget, including visibility and history                     |
| [Accounts](accounts.md)             | Cash/Card, starting balances, rename/order, held mapping and suggestions, setup confirmation |
| [Transactions](transactions.md)     | Dialog, CRUD, Direction, Cleared, list pagination                                            |
| [Transfers](transfers.md)           | Linked sides, edit/delete, imported candidate linking, card payments                         |
| [Credit cards](credit-cards.md)     | Payment Category, purchases/refunds, debt, waiting on                                        |
| [Splits](splits.md)                 | Lines, remainder, unsplit, card lines                                                        |
| [Reconciliation](reconciliation.md) | Equal/adjustment, locks, Unlock                                                              |
| [Imports](imports.md)               | Capital One CSV/QFX, Discover CSV, preview, matching, Unmatch, Approve                       |
| [Payees](payees.md)                 | Remembered Category, exact Bank Text rename memory, API-only global rename                   |
| [Search](search.md)                 | Payee/memo/split/Bank Text, all filters, empty/reset                                         |
| [Bank changes](bank-changes.md)     | Held, quiet changes/removals, accept/keep resolutions (`bank-sync`)                          |
| [Plaid](plaid.md)                   | Status, Sync now, needs-attention, consent, reconnect, webhook/daily                         |
| [Settings](settings.md)             | Cutover first-of-month default, first use/change/cancel/constraints                          |
| [Auth](auth.md)                     | Sign-in/out, owner gate, expired session, GitHub/email                                       |
| [Export](export.md)                 | JSON/CSV completeness and exclusions                                                         |
| [Shell](shell.md)                   | Routes, responsive navigation, theme, standalone iPhone checks                               |

## Route and public API coverage

Route consumers: `/sign-in` → Auth; `/` → Budget/Inspector/Targets/Categories/Settings/Credit cards; `/transactions` and `/transactions/[accountId]` → Accounts/Transactions/Search/Imports/Transfers/Splits/Reconciliation/Payees. `/bank` → Plaid/Accounts/Settings; `/settings` → Settings/Export/Auth. Shell spans the authenticated routes.

Each feature file's Sources line names the public Convex functions it covers. `scripts/app/featureMap.test.ts`, part of `bun run check`, fails when a public query, mutation or action is named in no feature file, when a journey is missing from its feature file, or when a feature file names a journey that does not exist.

Production credentials, real-bank setup, usage measurements and real-iPhone checks require owner/external access and remain outside a local seeded proof. Internal seed/migrations/cache rebuild and provisioning are setup, not alternate user entry points.
