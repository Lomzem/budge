# Settings and cutover date

Choose the date Budge begins accounting and prevent history from being cut off by later changes.

## Sub-features

- `cutover-first`, `cutover-change`, `cutover-cancel`, `cutover-invalid`: first use and date constraints.
- `cutover-default`: an unset cutover date proposes the first day of the current local month
- `cutover-later-preview`: saving a date later than the saved one opens a dialog named `Start on <date>?` instead of saving; nothing changes until `Move cutover date`. It lists, for each Account with Transactions before the new date (other Accounts are left out), the proposed Starting Balance on the new date with the Transactions that fold into it, what must be resolved first (bank changes, Transfers whose sides straddle the date, a Starting Balance dated after it), the new first month's Ready to Assign and changed Available (Now/After) with the Assigned amounts that go, and cautions (reconciled, uncleared with the cleared-balance change it causes, from a bank account now feeding another Account). Unsupported dates (not later, after today with Transactions before it, more than 250 Transactions, 250 bank rows or split lines, or 500 Assigned amounts before it) explain why. Cancel, Escape and the close button change nothing and return focus to the date field. With nothing dated before the new date, `Move cutover date` saves it; when that date is also after today, the preview adds `<date> is after today. Budge skips bank transactions before it.` A caution about one Transaction reads in the singular (`1 Transaction (…) that hasn't cleared counts …`). The preview opens with focus on Cancel; Tab cycles Close, the lists that fold in, Cancel, then Move cutover date.
- `cutover-later-move`: on a ready preview `Move cutover date` folds the earlier history into Starting Balances, drops the earlier Assigned amounts and moves the date; Reconciled history keeps it disabled until `Unlock the Reconciled history` is checked. A refusal (preview changed since, device date wrong, something to resolve) shows in the dialog footer and changes nothing. A blocked or unsupported preview has no Move button.

## How to get to it (user POV)

- `Settings` Section (`/settings`) → `Cutover date` region; a configured budget offers Change.
- First sign-in on an empty budget: the Budget shows the same Cutover date setup card, and keeps it on screen after the first save (it doesn't vanish under the pointer) until the next visit.
- Add Account with no cutover date (sidebar or Transactions): the same date control stays inside Add Account; Save continues there and focuses Name, with the saved date on the balance field label. Escape closes the dialog without creating an Account.
- Bank page (`/bank`) with no cutover date: the same card sits above Connections (after the page notice, which asks for the date when Plaid is set up), and stays after the save until the next visit.

## Driving it with Playwright

Journeys (`bun run app verify <name>` reseeds the journey's fixture, drives it, and keeps its evidence; the source is `e2e/journeys/settings.ts`, also run by `bun run test:e2e:local`):

- `settings/start` (empty-budget): under a fixed browser clock in the journey zone (America/Los_Angeles), at 2026-11-01T06:59Z (October 31 locally, November 1 in UTC) the Budget proposes 2026-10-01 and at 07:01Z the Bank page proposes 2026-11-01; saving it there (focus moves to Change) and importing a bank file into a new Account previews only the 2026-11-01 row (the 2026-10-31 row never appears) and imports it, leaving `Transactions 1 Unapproved`; the cash Account starts with $100 Cleared on the saved date and the imported row leaves $88 in it and Ready to Assign after reload. At 320 px a new card's dated field sets its $50 debt; the card keeps that balance after reload, with its Payment Category and no change to Ready to Assign. A month worked out in UTC fails the first step on every machine.
- `settings/cutover` (empty-budget): before a date there is no Cancel and the sidebar's Add Account opens with the date control focused; Escape returns to Add Account. On a 320 px phone, Transactions Add Account saves the date in place, focuses Name, and labels both balance fields with that date. Escape returns to Add Account; Settings shows the date after reload, when the Budget's card is gone; a cancelled change keeps the date and a saved one moves it; Previous month stops at the cutover month; a later date with nothing dated before it opens its preview, whose `Move cutover date` saves it and returns focus to Change; a date 17 days after today with nothing before it opens on Cancel and says Budge skips bank transactions before it.
- `settings/later-start` (budget-with-accounts): moving the date to the first of this month opens the preview, showing the three Accounts' sections, a Checking Transaction list, and the month's Ready to Assign, with focus on Cancel; Tab from Cancel reaches Move cutover date, Close, then the first list that folds in, and Shift+Tab from Cancel reaches the last list; Cancel and Escape close it with focus back in the date field, also when Escape follows Save before focus has moved into the preview, and the saved date unchanged after reload; tomorrow's date explains it has no preview yet. Halfway down the preview at desktop width its Cancel button is wholly on screen (the sticky dialog footer stays inside the scroll area); at 320 px with every Account's list open, `expectNothingPastTheRightEdge` finds nothing past the screen or hidden past a box's right edge. The numbers are proven in `convex/settings.test.ts`, not here.
- `settings/later-move` (budget-with-accounts): after reconciling Card and unclearing one Checking row from last month, the preview names Card’s Reconciled history and Checking’s cleared-balance change, in the singular for its one row. `Move cutover date` stays disabled until the unlock is checked. The preview opens on desktop. At 320 and 390 px the unlock and Move button clear the pinned header, and the open preview fits the viewport. Escape closes it at 320 px. At 390 px the move closes the dialog and the page fits the viewport. Settings keeps the new date after reload and Checking’s earlier Cleared rows disappear. Apply, retry, stale-preview and API undo accounting are covered in `convex/settings.test.ts`.

Drive by hand: pre-cutover manual Transactions and file rows (see Constraint below).

Preconditions:

- Authenticated baseline from the index; reseed before independent mutations.

- **First use:** seed empty-budget, navigate `/`; scope `page.getByRole("region", { name: "Cutover date", exact: true })`; the input is `getByLabel("Cutover date")`. The date field proposes the first of the current month (`settings/start`); fill Date with an invented current ISO date, Save; require the saved date beside `Change` and the ability to create an Account. Reload and verify saved date. Before setup, Add Account opens the same date control in its own dialog. Save continues immediately into the dated Account form, without navigation. Cancel appears only when a cutover date already exists.
- **Change/cancel:** on `/settings`, Change, Date = earlier valid date, Cancel; require original date. Repeat and Save; require new date after reload. Change moves focus into the date field; Cancel, Escape and a successful Save return it to Change (`settings/cutover`).
- **Constraint:** moving the cutover later now opens the preview (`settings/later-start`); `setCutoverDate` still refuses a later date with Transactions before it (`convex/transactions.test.ts`, not reachable from the UI). Manually save a Transaction before cutover and require refusal. Import a file with earlier rows and require them filtered before preview; an all-earlier file says `Nothing in this file is dated on or after the cutover date.` (manual drive).

## Gotchas

- At the cutover month, `Previous month` is disabled.
- Settings also holds `Theme`, `Export` and `Sign out`; see `shell.md`, `export.md`, `auth.md`.
- Sources: public `settings.get/setCutoverDate/previewLaterCutover/applyLaterCutover/lastMove/undoLaterCutover`. The last-move query and undo mutation are API coverage. Real production setup is owner work and outside this local proof.
