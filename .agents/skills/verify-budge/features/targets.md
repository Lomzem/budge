# Targets and Upcoming

Set Monthly or By date Targets, fund the missing amount, and see the upcoming obligations.

## Sub-features

- `target-monthly`: refill versus set aside, optional due day.
- `target-date`: dated goal with optional repeat and edit/remove.
- `target-assign`, `target-upcoming`: progress, funding and next-30-days list.

## How to get to it (user POV)

- Budget → Category inspector → Add Target or Edit Target; Upcoming sits in the side panel at 1024 px and up while no Category is open (the inspector takes the panel when one is), and in a collapsed disclosure before the table on narrower screens. Choose an Upcoming item to open its Category inspector in the due month, including hidden Categories; nothing is assigned just by opening it.

## Driving it with Playwright

### Journeys

- `targets/monthly`: `target-monthly`, `target-assign`, `target-upcoming`: funding from the table restores focus, both Target bars reach 100% without a `Funded` label, Assigned and Ready to Assign survive reload, and the Upcoming item stays without `Not funded`. At 320 px the collapsed list shows one visible `Due` / `Target` heading while each row button's accessible name includes `Target` and its amount, opens the due month, and reaches hidden Categories without restoring them.

### Manual recipes

Preconditions:

- Authenticated baseline from the index; reseed before independent mutations.

- **Monthly (inspector funding and Available color):** open Emergency Fund inspector, add a monthly `Set aside the amount` Target for current Assigned plus $25 with `Due day` matching today (Save), then click `Assign $25.00` in the inspector (table funding is covered by `targets/monthly`). Require both bars at 100%, green Available, no Funded label, Assigned +25, Ready to Assign −25, and the Upcoming item without `Not funded` after reload.
- **Modes:** Edit Target, choose Refill up to the amount with known prior Available; require needed = max(0, target − prior Available − Assigned). Switch to By date, fill Available by and Repeat/Every how many months; require inclusive-month rounded-up funding and next due date after its month. Navigate months through the ordinary Budget controls to check rollover, not an internal clock setter.
- **Remove/mobile:** Edit Target → Remove Target; require `Add Target` (no Target summary) after reload, unchanged Assigned. Check Upcoming at 320 px, and a hidden Category Target still appears when due within 30 days. Restore assignments via UI.

## Gotchas

- Target controls appear only on non-payment Categories; Credit Card Payment Categories show Card payment instead.
- Target descriptions use commas before the due day or repeat interval. Upcoming uses today, even when viewing another month. A single `Due` / `Target` column header sits above the list; each item shows date, Category and Target amount, with Hidden on hidden Categories. `Not funded` appears only on unfunded items due this month; due exactly 30 days ahead is excluded, and Amount shows the full Target amount rather than the funding shortfall.
- **Manual drive:** invalid/nonpositive Amount shows an alert; By date needs a date and Repeat needs a whole interval of 1–120 months. Require failed validation to leave the dialog open and the saved Target unchanged.

- Due day changes scheduling, not amount. Month-end due dates clamp; repeat interval is 1–120 months.
- Sources: public `categories.setTarget`, `budget.assignNeeded/month`.
