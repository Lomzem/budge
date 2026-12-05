# Budget

Give money a job by editing a Category's Assigned amount and see Ready to Assign change. Move between months without losing the saved assignment.

## Sub-features

- `budget-entry`: direct route, desktop sidebar, and the phone tab bar reach Budget.
- `budget-assign`: adding $10 to Groceries lowers Ready to Assign by $10.
- `budget-assignment-drafts`: while an assignment saves, its attempted amount shows `Saving…` and totals stay server-confirmed (labeled `Last saved totals`). Relative entries use the latest attempted amount. A refusal retains the attempted amount and offers Retry or Enter; Escape restores the saved amount. Attempts are shared by the table and phone inspector for the same Category and month.
- `budget-persist`: reload retains Assigned and Ready to Assign.
- `budget-savings`: Savings funds Ready to Assign just like Checking; Cash-to-Cash Transfers change neither Ready to Assign nor Category assignments.
- `budget-month`: next then previous month preserves the original month's Assigned; Ready to Assign is global. Away from the current month, `This month` returns to it. At desktop its space stays reserved when current; below `sm` the action is inside the month picker.
- `budget-mobile`: below `sm` the table shows Category, Assigned and Available (one row per Category with its status and Target bar under the name; a card's `waiting on` notes show only from `sm`, and the inspector lists them under Card payment); down to 320 px Assigned stays an editable field in the table; the money columns follow the table's own width, not the screen's: under 28rem (448 px) of table, as on a phone or at 1024 px beside the sidebar and the inspector, the Available column folds under Assigned (header `Assigned` over `Available`, each row's and group's Available stacked under its Assigned), from 28rem Available has its own column and from 36rem (576 px) Activity does too; an Assigned of $999,999.99, its Available and seven-figure Group totals read in full at 320, 390, 1024 and 1280 px; a Target's `Assign $X to <name>` button shows under an overspent Category too, and the Category's inspector dialog (`Assigned this month`) keeps its header with Close pinned while it scrolls. It opens, and `Previous`/`Next Category` reopen it, scrolled to the top, and those buttons truncate a long name on one line (the full name is in their label). Nothing overflows at 320 px. The `Needs you` actions use short text below `sm` (`N overspent`, `Bank: N to do`). Ready to Assign is a full-width row with its label on the left and the amount (never wrapped) on the right, and `Needs you` is a wrapping list of plain text actions with no horizontal scrolling. The list appears only when an exception exists.
- `budget-negative`: assigning more than Ready to Assign turns Ready to Assign red and adds the `Needs you` warning `Assigned $X more than you have`.
- `budget-groups`: each Category Group header row totals its visible and hidden Categories' Assigned, Activity and Available.
- `budget-collapse`: each group header is a button (`aria-expanded`) that collapses its Categories; the header keeps its totals and, when any is overspent, `N overspent`. The choice is kept per browser (localStorage), and opening a Category in a collapsed group (by `Needs you` or `Previous`/`Next Category`) expands it.
- `budget-month-jump`: the month heading is a button (`<Month Year>, choose a month`) that opens a year grid with `Previous year`/`Next year`; arrow keys move within the grid, months before the cutover month are disabled, and the arrows keep working. Each month change replaces the current history entry with a real navigation (`keepInUrl` in `src/lib/keepInUrl.ts`), so Back from another Section returns to the month viewed last, even after a reload. A history entry without `?month` is the current month: Back or Forward to one shows it, including a same-page traversal SvelteKit applies without navigating (such as Back past the `#main` entry Skip to content makes), while a link into the Budget without a month keeps the month viewed last.
- `budget-target-assign`: a Category whose Target needs money shows `Assign $X to <name>` in its row.
- `budget-carry`: a Category's Available rolls forward into the next month.
- `budget-status`: a met Target shows no status, only its full bar and green Available; a short one says how much more it needs.
- `budget-review-links`: the `Needs you` items: `N Uncategorized`, `N Unapproved` and `N bank changes` (`500+ bank changes` past the newest 500) link into the Transactions page already filtered (the last to Status `Bank changes`); `N Categories overspent` opens the first overspent Category's inspector. The Budget waits for every count before it paints. Every overspent Category, even hidden ones, is reachable without changing visibility.

## How to get to it (user POV)

- Open `/` directly after sign-in.
- Choose `Budget` in the desktop sidebar or the phone tab bar.
- The month is an h2 (holding the month picker button) between `Previous month` and `Next month`; below `sm` `Add Category or Group` is an icon button at the end of that row whose menu offers `Add Category Group` and `Add Category` (Credit Card Payments can never take a Category; Add Category can also make a new group).
- From Budget, the `Needs you` region's `… Uncategorized` and `… Unapproved` links lead to `/transactions?category=uncategorized` and `/transactions?status=unapproved`; the `… overspent` action is a button that opens the inspector. Click a Category row or its name button to select it. Row clicks leave controls and text selection to their own behavior. See [categories.md](categories.md) for row menus.

## Driving it with Playwright

### Journeys

- `budget/assign-back`: while an Assigned save is held, focusing the field shows the pending amount; typing the old amount back saves it, and the old amount and Ready to Assign survive a reload once the held save lands.
- `budget/assign-relative`: two +5 saves while the first response is held persist +10; a newer typed draft survives the older response; saved totals and carry-forward, group Assigned and Available remain correct. A card-funded deficit assignment lowers its waiting-on amount without changing Payment Available.
- `budget/assign-refusal`: a refusal after focus moves retains the attempted amount with a single `Not saved` alert, remains scoped to its month, and Retry saves without retyping, including Ready to Assign after reload. On a 320 px phone, a refused table assignment shows in the inspector and retrying it there updates the table and persists after reload.
- `budget/assign`: `budget-assign`, `budget-persist`, `budget-month` in the current month; Enter saves and moves to the next Category's Assigned field (the last one stays put); invalid text shows a short hint below the field, aligned to its right edge (at 390 px the journey checks it is scrolled clear of the tab bar and the next Category's row), and the screen-reader alert exists only while there is an error; ArrowDown/ArrowUp move between Assigned fields (saving a changed amount first; an invalid one keeps focus).
- `budget/needs-you`: `budget-review-links`: the Uncategorized and Unapproved actions land on a filtered register, and the overspent action opens the first overspent Category; each further click steps to the next one, scrolling a visible row to the middle of the screen. `Needs you` lists the over-assigned and overspent items first, then the Bank action (red when a connection needs a reconnect or failed), then the register links. Both seeded overspent Categories can be hidden and opened in succession without restoring them; at 320 px every action is in the viewport with a 44 px touch target, and a touch opens a hidden deficit.
- `budget/month-jump`: `budget-month-jump` at 320 and 1280 px: cutover bounds, This month, keyboard grid and focus, held month loading, per-month Assigned, reload and Back/Forward (including Skip to content).
- `budget/large-amounts`: Groceries Assigned $999,999.99 saved at 390 px and reloaded; at 390, 320, 1024 (beside the sidebar and inspector) and 1280 px, Groceries' Available and the Everyday group's seven-figure Assigned and Available each show exactly once in full, no table cell or Assigned field is cut short (`expectEveryAmountShownInFull`), and nothing passes the right edge.
- `budget/phone-groups`: at 320 px Assigned is edited in the table and survives a reload, and group totals show Assigned over Available; `budget-collapse`: a group with an overspent Category collapses, keeps its totals, shows `N overspent` (N its overspent Categories), stays collapsed after a reload, and the overspent action expands it.
- See also `shell/navigate` in [shell.md](shell.md): `budget-entry` and phone navigation/overflow only.
- `accounts/savings-budget` in [accounts.md](accounts.md): `budget-savings`.

### Manual recipes

Preconditions for the manual recipes: baseline fixture and authenticated `page`; start in the current month at `/`, with the `Budget` H1 and `getByRole('textbox', { name: 'Assigned for Groceries' })`.

- **Negative warning (manual):** fill Groceries Assigned with Ready to Assign plus $1 more than its current amount and press Enter. Require Ready to Assign shows `−$1.00` (a Unicode minus, U+2212, as every negative amount is written) and the `Needs you` region lists `Assigned $1.00 more than you have`. Restore and require the warning gone.
- **Group totals (manual):** scope `getByRole('rowgroup').filter({ hasText: 'Credit Card Payments' })` style per group; require its header row's Assigned, Activity (desktop only) and Available to equal the sum of all its Categories, including individually hidden Categories in that group. Change one Assigned and require the header total to move by the same amount.
- **Carry-forward (manual):** record Groceries Available, click `Next month`, and require next month's Available to start from that amount plus next month's Assigned and Activity.
- **Review links (manual):** on the seeded Budget, require the `N Uncategorized` and `… Unapproved` links when the fixture has such rows; click each and require the `Transactions` heading with the Category filter at `Uncategorized` (or Status at `Unapproved`) and only matching rows. When a shown Category is overspent, click `N Categories overspent` and require the inspector region, named by its heading after the first overspent Category. If the fixture has none, the link is absent by design: record the journey as blocked by fixture, not passed.

## Gotchas

- **Manual drive:** at 320 px edit `Assigned for Groceries` in the table or `Assigned this month` in its inspector dialog; blur and Enter each save, Escape puts back the saved amount, sums such as `100+20` save their total, and invalid text keeps the draft and announces alert `Enter an amount, such as 120.00, 100+20, or +5 to add. Escape puts back the saved amount.` and shows `Try 120.00, 100+20 or +5. Esc restores.` under the field (omitting the Escape hint on touch screens), pushing the rows below down rather than covering them, without changing the saved amount. At `lg` and up, the side panel shows `Upcoming` until a Category is open; below `lg` Upcoming is a collapsed disclosure before the table. Reload to prove persistence.
- **Manual drive:** navigate back to the cutover month and require `Previous month` disabled. With suitable Transactions and hidden Categories, verify `$X of spending has no Category yet` (or `of income`) under `Ready to Assign`, and the `Hidden` region with Available amounts for individually hidden Categories; a negative hidden amount is red with the screen-reader label `Overspent`. An overspent visible Category shows in `Needs you` and in its own row, not in a separate list. Use `Show <name>` to return a hidden Category or group to the table.

- The viewed month is in the URL as `?month=YYYY-MM` (dropped for the current month), so reload, Back and a shared link keep it. The recipe edits the current month.
- Ready to Assign is global, including future assignments. Do not assert it equals only this month's income.
- Wait for reactive controls and persisted values; a changed input by itself proves only a draft.
- See also `targets/monthly` in [targets.md](targets.md) and `inspector/move-money` in [inspector.md](inspector.md); these are cross-references, not Budget journey coverage.
- Sources: public `budget.month/setAssigned`.
