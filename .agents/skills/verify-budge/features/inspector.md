# Inspector, move money and Cover

Inspect a Category, move Assigned between jobs, and cover Overspending from Ready to Assign.

## Sub-features

- `inspect-open`: keyboard opening/closing on desktop and phone.
- `move-money`: an explicit From/To form (this Category on one side, a searchable Category picker on the other, a `Swap From and To` button) that preserves Ready to Assign. Once anything is chosen, typed or refused, a `Clear` button empties the form and focuses the picker, and Escape inside the form does the same instead of closing the inspector, in the side panel and in the phone dialog alike; a clean form's Escape closes as before. A done move is announced politely (`Moved $10.00 from Groceries to Coffee.`), naming the From, To and amount as submitted, even if the form was swapped or retyped while it was on its way.
- `cover`: cover exactly the negative Available from Ready to Assign, or `Cover from another Category`, which fills the shortfall into the move form with this Category as To and opens the donor picker. Choosing a donor focuses Amount; only Move submits. A done cover is announced politely with the amount the server covered (`Covered $88.29 for Dining Out from Ready to Assign.`), which can exceed the button's amount if Available fell meanwhile.
- `inspect-manage`: rename the Category in place from the header, and its `<name> actions` menu (Rename, Move to group, Hide, Delete…).

## How to get to it (user POV)

- Budget table → Category row or Category-name button, or the `Needs you` action `N Categories overspent`, which opens the first overspent Category (each further click the next). An overspent hidden Category opens from this action without restoring its visibility. An Upcoming action can also open a hidden Category.
- At 1024 px and up the inspector sits in a sticky side panel that scrolls on its own; opening it focuses the region without scrolling the page. Below that it opens as a dialog whose `Assigned this month` row is an editable amount field (the table keeps its Assigned field too, even at 320 px), with an `Other Categories` nav of `Previous Category: <name>` and `Next Category: <name>` buttons (the visible name truncates on one line) that switch the dialog to the neighboring Category, scrolled to the top, and focus its Assigned field. The dialog opens scrolled to the top, with Ready to Assign in view.

## Driving it with Playwright

### Journeys

- `inspector/move-money`: `inspect-open` and `move-money` by keyboard and at 320 px, month-loading inertness, outside menu dismissal without action, nested Escape, search and swap, late move result and draft preservation, Clear/Escape and focus return.
- `inspector/cover-and-manage`: `cover` from a donor or Ready to Assign (including a stale shortfall), and `inspect-manage` at 1280 and 320 px: refused rename, draft ownership across Category switches, move/hide/delete, late hide and focus, with saved balance/history checks.

### Manual recipes

Preconditions:

- Authenticated baseline from the index; reseed before independent mutations.

- **Inspect:** focus `getByRole("button", { name: "Groceries", exact: true })`, press Enter; require `getByRole("region", { name: "Groceries", exact: true })` visible and Left over from last month visible; opening focuses the region (the side panel at ≥1024 px, the dialog below). Escape from inside the region or Close Groceries must restore focus. Repeat at 320 px: it opens as `getByRole("dialog", { name: "Groceries" })` scrolled to the top, and Close or Escape returns focus to the Category-name button.
- **Move:** record Assigned for Groceries/Coffee and Ready to Assign; in region click `Swap From and To` so Groceries is From, open the `To` picker, type `Coffee` and choose it (focus moves to Amount), fill Amount 10.00, submit `Move` (in the `Move money` section). Require Assigned −$10/+ $10 and Ready to Assign unchanged; reload and reopen. Swap back to reverse and verify.
- **Cover (journeyed in `inspector/cover-and-manage`; repeat by hand only for a Cash Category):** create an invented outflow large enough to overspend an ordinary Cash Category using Transaction UI; select it on Budget. Click its `Cover $… from Ready to Assign` action (inspect actual amount in ARIA). Require Available exactly zero, Assigned increased by deficit and Ready to Assign decreased by deficit; reload.

## Gotchas

- **Manual drive:** check the Target surface on ordinary Categories (Add/Edit Target, progress and Assign when needed) and `Card payment` on Credit Card Payment Categories.
- Hiding or deleting the open Category from its inspector closes the inspector and puts focus on the Category beside it: the next one in its group, else the previous one, else its group, else the main region. Moving it to a collapsed group opens that group, keeps the inspector open, and retains focus on the actions button.
- **Manual drive:** the From/To picker includes hidden Categories and excludes the current Category. Zero, negative or invalid Amount shows `Enter an amount above zero, such as 25.00.`; a positive move may make the source Assigned negative while preserving Ready to Assign.

- A touch probe must turn on touch emulation (`useATouchScreen`) before it measures a menu: touch emulation removes the scrollbar and moves a centered dialog and its menu about 12 px. A point measured before that can land inside the menu.
- Under an open menu, Playwright's `locator.click()` on a page element times out because the dismiss layer covers it. Use `clickTheSpotOf` (`e2e/journeys/journey.ts`) to click the point the user sees. Just after a press closes a menu, `locator.click()` also waits until the layer leaves (up to 600 ms), so it can't prove that a quick next click reaches the page; use `clickTheSpotOf` there too.
- Cover requires actual negative Available; if fixture has no negative Category create Overspending via UI or report blocked, not passed by opening an inspector.
- Sources: public `budget.moveMoney/cover/month`, `categories.list/rename/move/setHidden/remove`.
