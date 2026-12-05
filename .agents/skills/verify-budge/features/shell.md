# Navigation, theme and standalone iPhone

Navigate between budgeting views and retain theme choice.

## Sub-features

- `shell-nav`: four Sections (Budget, Transactions, Bank, Settings) in the desktop sidebar and the phone tab bar; direct routes.
- `shell-theme`: `Match this device`/Light/Dark persistent choice on Settings (radiogroup `Theme`); without a stored choice it follows the device.
- `shell-install`: standalone iPhone launch, resume and auth.
- `shell-stable`: no layout shift on any page at desktop or phone width.

## How to get to it (user POV)

- Desktop (`lg` and up): the `Sections and Accounts` sidebar lists the Sections, then each Account under its Cash/Credit group with balances; `Add Account` sits beside the Accounts heading.
- Phone: the `Sections` tab bar at the bottom. Transactions lists the Accounts as a `nav` named `Accounts` above `All Accounts`, inside the `Your Accounts` disclosure (collapsed unless opened before; arriving with a query string forces it closed); an Account page keeps the Transactions tab current (`aria-current="true"`).
- Plain counts: Transactions shows the Unapproved count, Bank the things that need the owner. The current phone tab uses bold, underlined text; count arrival does not move the icons. Below `sm`, counts over 99 read `99+` visually; the accessible name retains the full formatted count. Screen readers hear `Transactions 3 Unapproved`.
- Settings → `Theme` radio group.

## Driving it with Playwright

Journeys (`bun run app verify <name>` reseeds the journey's fixture, drives it, and keeps its evidence; the source is `e2e/journeys/shell.ts`, also run by `bun run test:e2e:local`):

- `shell/navigate`: Budget landing, every sidebar Section on its first and later visits with no `Loading…` status (a MutationObserver watches every `role="status"`), a wheel over the Budget table and the sidebar scrolling the page, then the 320 px tab bar to every Section and an Account (`shell-nav`).
- `shell/cold-start`: with the `settings:get` result withheld on a cold load of Transactions, a switch to Settings shows only the shell's `Loading…` and no Settings heading; once released, Settings opens with its Cutover date and no `Loading…` status.
- `shell/failed-query`: with every `settings:get` result turned into a query failure, a load of Budget shows `Budge couldn't reach its server. Try reloading the page.` and no `Loading…` status. When the failure carries a public error (`failQueryResult(...).withErrorData`), Bank shows that error's message in its place. A failed shell query fails the whole app, as a failed owner check or Accounts query does.
- `shell/phone-pages`: at 390 px, every Section and the Checking register load and scroll to the page's end (`shell-stable`).

Every journey runs under the layout-shift guard (`e2e/journeys/layoutShift.ts`): a shift fails the journey and names the elements that moved unless it comes within 500 ms of input, or while a request sent within 500 ms of input is pending and up to 500 ms after its result arrives (a mutation once the page has synced its commit, a new query once its first result lands). A switch of the pointer type (touch emulation turned on or off) counts as input, because its media queries change the layout. The switch has no event time, and the observer can report its shifts before the media queries announce it, so the guard excuses every shift since its last look that found no switch. A shift is excused by an input only from 50 ms before it, because Chromium times a shift at the start of the frame that handles the input. A shift whose every source keeps its box to 0.1 px is not a move, so the guard skips it; a shift with no sources still fails. Background updates and page loads with no input still fail. It watches the `WebSocket` the page uses, so a journey's `routeWebSocket` (as in `e2e/heldResponse.ts`) does not hide held requests or forged answers from it.

The recipes below cover what the journeys leave out.

Preconditions:

- Authenticated baseline from the index; reseed before independent mutations.

- **Navigate:** require the heading, `aria-current="page"` on the Section, and no horizontal overflow at 320 px.
- **Theme:** on `/settings`, choose `getByRole("radio", { name: "Dark" })`, capture; reload, require the choice kept and readable contrast. Repeat Light and `Match this device`; change the OS color-scheme preference for `Match this device` and require the app follows it. Check focus visibility.
- **Standalone iPhone:** install from Safari’s Share menu. Verify standalone launch, GitHub/email auth, live data after background/resume, 7-day session renewal, safe areas and light/dark status bar.

## Gotchas

- **Load:** a hard load of any Section paints the sidebar (or the phone tab bar) with the Sections at once, with `Loading…` in the page area; the Accounts list, the counts and the page join together once the owner check, the Accounts, the Bank Connections, the current Budget month and the shell queries (`src/lib/shellQueries.svelte.ts`) have each loaded or failed, so a first switch to any Section shows no `Loading…`. Only a forbidden account or an unreachable server (any of the owner check, the Accounts or a shell query failed) shows the centered Budge screen.
- **Focus after a dialog:** closing any dialog focuses what opened it (for a dialog opened from a menu item, the menu's trigger), else the destination its page names (each feature file lists them), else `#main`; focus on `<body>` after a dialog closes is a bug. When another dialog stays open beneath it, focus stays inside that dialog: on its opener, destination or fallback when inside it, else its first focusable control.
- **Manual drive:** keyboard-activate `Skip to content` and require focus on `#main`. In the sidebar, verify the Unapproved and Bank counts, Cash/Credit group totals and each Account balance against the `Your Accounts` disclosure at phone width.

- Desktop Chromium mobile emulation does not prove iOS installation, safe areas, standalone auth or resume. No real-device proof in this run.
- Sources: `e2e/journeys/shell.ts`; no additional public Convex API. Deployment/CI and capacity measurements are operational prerequisites, not UI paths; they remain outside local verification.
