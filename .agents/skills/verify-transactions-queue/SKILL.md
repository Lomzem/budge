---
name: verify-transactions-queue
description: 'Check the Transactions register (RegisterController, the Categorize sheet and the Composer) against a TLA+ model and the real code. Use when a change touches rowOperations.ts, triageQueue.ts, heldOrder.ts, outgoingRows.ts, or register, triage, composer, selection, registerUndo, registerRows or registerFilters in src/lib/features/transactions, the transaction functions in convex/transactions, or the convex and convex-svelte versions, and when an approval, Category, Undo, selection, new Transaction or Categorize card shows the wrong thing, moves, duplicates or disappears.'
---

# Verify the transactions queue

The register shows approvals, Categories, edits and new Transactions before the server confirms them. Taps, answers, refusals, filter changes and the Categorize sheet can overlap in many orders, and a bad order shows the user something false or loses their work.

The TLA+ model in `verify/transactions-queue/RegisterOperations.tla` covers one `RegisterController` with its sheet, one `Composer` and one server. TLC tries every order inside the bounds below. The check then replays model runs on the real controllers, the real Convex client and the real Convex functions. Only the network and the editor form are scripted.

## Does my change touch it?

Sync commit: `d60f28c`. At this commit the model was last confirmed to describe the code.

```sh
git diff d60f28c -- src/lib/features/transactions convex/transactions package.json bun.lock
```

Compare the diff with this list. If it changes a listed function, or a `convex`, `convex-svelte` or `svelte` version, run the check.

| File in `src/lib/features/transactions/`                             | Covered functions                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain/rowOperations.ts`                                            | Everything except `laneOf`. Fingerprints are always equal.                                                                                                                                                                                                                                                                                                |
| `domain/triageQueue.ts`                                              | `showNext`, `leaving`, `settle`, `advance`, `skip`, `refuse`, `back`                                                                                                                                                                                                                                                                                      |
| `domain/heldOrder.ts`, `heldOrder.svelte.ts`                         | `hold`, `resnapshot`, `release`, `placeFor`, `arrange`, `#view`                                                                                                                                                                                                                                                                                           |
| `domain/outgoingRows.ts`                                             | `admitsCreated` for the approval and date filters, `placeOutgoing`                                                                                                                                                                                                                                                                                        |
| `register.svelte.ts`                                                 | `#settle`, `#begin`, `#projected`, `#confirm`, `#refuse`, `#hold`, `isBusy`, `isPickerLocked`, `#bulkApproveOverlapsPending`, `select`, `startSelecting`, `stopSelecting`, `#beginBulk`, `edit`, `#beginEdit`, `#settleEdit`, `pickCategory`, `#linksAnImport`, `#categorizeRow`, `saveCategory`, `approve`, `approveEvery`, `categorizeSelected`, `undo` |
| `triage.svelte.ts`                                                   | `open`, `close`, `settle`, `find`, `pick`, `skip`, `back`, `split`, `#ready`, `#show`, `#turnTo`, `#handOff`, `#save`, `#leave`, `#afterSave`, `#refused`                                                                                                                                                                                                 |
| `composer.svelte.ts`                                                 | `attach`, `review`, `#open`, `#create`, `#revise`                                                                                                                                                                                                                                                                                                         |
| `selection.svelte.ts`                                                | `settle`, `set`, `clear`, `mark`, `owns`, `of`                                                                                                                                                                                                                                                                                                            |
| `registerUndo.svelte.ts`                                             | `begin`, `claimUndo`, `clearSelection`, `take`, `retiring`, `#retireAt`, `#isRetired`, `destroy`                                                                                                                                                                                                                                                          |
| `registerRows.svelte.ts`, `registerFilters.svelte.ts`, `rowFacts.ts` | `#arrive` over the two lists, `filtering`, `byPayee`, `change`, and which of a Transfer, a split and a Category a row shows                                                                                                                                                                                                                               |

Outside that folder it covers `list`, `create`, `update`, `categorize`, `categorizeMany`, `undoCategorizeMany`, `approve`, `approveAll`, `approveMany` and `unapprove` in `convex/transactions`, and the order of refusals, transitions and list callbacks in `node_modules/convex/src/browser/sync/`.

Each action in `RegisterOperations.tla` has tags such as `\* reg:882 async approve(row: Row) {` that name its line and the text on it. `SOURCES` in `verify/transactions-queue/check.ts` maps the three-letter code to the file.

## Run it

```sh
bun install --frozen-lockfile
bun verify/transactions-queue/check.ts
```

The check takes about a minute. It needs `mise`, which supplies the pinned Java and TLC. It writes its scratch files to `TMPDIR`.

At the sync commit it exits 1. The six `finding` lines say `FAIL`, one for each open bug below. Every other line says `ok`. Any other `FAIL` is new.

Read each TLC result with the `/statechart` skill. The model is `verify/transactions-queue/RegisterOperations.tla`, the configs are the `.cfg` files beside it, and the plain-English view is `RegisterOperations.view.mjs`. `RegisterOperationsChart.cfg` is small enough to draw in full. The other configs exceed the chart size, so read their report. They describe the code as written, so a config that reaches an open finding stops there.

## What it promises

| Rule                 | Promise                                                                                                    | Harm when it breaks                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `LatestWins`         | A row shows the newest change that the user made to it.                                                    | An older answer replaces a newer Category, or an approved row still looks unapproved. |
| `RefusalRestores`    | When the server refuses the newest change, the row shows what it showed without it.                        | A refused change still looks saved.                                                   |
| `UndoOnlyConfirmed`  | Undo is offered only for changes that the server confirmed.                                                | Undo reverses something that never happened.                                          |
| `UndoOwnership`      | Undo never reverses a row that the user changed again later.                                               | Undo erases newer work.                                                               |
| `SelectionOwnership` | A bulk action clears only the selection and Select visit that it started from.                             | A new selection disappears.                                                           |
| `NoMoveUnderFinger`  | A row that the user just changed keeps its place among the rows that nothing else changed.                 | The next tap lands on the wrong row.                                                  |
| `NoLostDraft`        | Every submitted draft is saved, on its way, kept for Review, open in the editor, or discarded by the user. | A Transaction vanishes.                                                               |
| `NoDuplicateCreate`  | In a list that holds it, each new Transaction shows exactly once, saved or pending.                        | The user sees it twice, or not at all, and adds it again.                             |
| `SilentAfterDestroy` | A closed page sets no error, offers no Undo and opens no editor.                                           | An editor or a message appears on another page.                                       |
| `RefusalReturns`     | A refused pick always comes back: as a card, or as a message once the sheet is closed.                     | A row stays uncategorized and nobody says so.                                         |
| `CardMovesByHand`    | The sheet leaves a card that still needs a Category only when the user picks, skips or goes back.          | The user categorizes the wrong Transaction.                                           |

TLC also reports a deadlock when the page stops with a request unanswered.

## Findings

Six bugs are open at the sync commit. The model gives the shortest path to each, and the real code follows it to the same bad state. `FINDINGS` in `check.ts` names the config, the rule and the `Fixes` entry that models a repair. With all six repairs on, every rule holds in every config.

- `NoLateHandOff` breaks `SilentAfterDestroy`: in the sheet, pick a Transfer whose other side is already imported, then leave the page while the lookup is out. The lookup answers, and `#afterSave` in `triage.svelte.ts` still calls `#handOff`. The editor opens on whatever page the user went to.
- `BulkUpdatesHeld` breaks `LatestWins`: under the Unapproved filter, change the Category of a row, so that the row is held. Then press Approve. `approveEvery` in `register.svelte.ts` never updates the held snapshot, so the approved row stays on the page as unapproved. A refused change on that row shows the same stale snapshot, which breaks `RefusalRestores` too.
- `KnowOwnCreates` breaks `NoDuplicateCreate`: add a Transaction while the list does not show it, for example under another filter or while the list loads. Add an identical one, then return to a list that holds the first. `#create` in `composer.svelte.ts` recorded only the ids on the page, so `reconcileOutgoing` takes the first row for the second, and the pending one is hidden until its answer arrives.
- `HoldWithinSection` breaks `NoMoveUnderFinger`: press Approve all, then change the Category of an approved row before the answer. `placeFor` in `domain/heldOrder.ts` places the held row after its old neighbour, which was in the Unapproved section. When that neighbour moves into Approved, the held row jumps with it.
- `SheetWaitsForTransfer` breaks `LatestWins`: in the sheet, pick a Transfer, press Back, and pick a Category instead. The register locks the picker while a Transfer is being saved (`isPickerLocked`). `pick` in `triage.svelte.ts` does not. The Transfer lands over the newer pick, and the server then refuses the Category.
- `SettleOncePerAnswer` breaks `CardMovesByHand`: approve a row that has no Category, then open the sheet on it. The register without a filter is two lists, and each calls `#arrive` in `registerRows.svelte.ts`. When the approval arrives, the row has left the first list and is not yet in the second, so `triage.settle` moves to another card.

## Read a failure

One bug often fails several lines. Read the `real code against X` lines first, because they name the bug.

| Line that fails                             | Meaning                                                            | Next step                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `code references`                           | Code moved, or a tagged line is gone.                              | If it only moved, update the tag. If it is gone or its behaviour changed, update the action.                                       |
| `real code against X` with `HAS THIS BUG`   | The real code follows the path of broken variant X to its bad end. | This is a real bug. Fix the product code.                                                                                          |
| `finding X` with `HAS THIS BUG`             | An open bug from the list above.                                   | Fix the product code, then follow step 3 of "Update it".                                                                           |
| `finding X` with `no longer does this`      | The bug is gone, or the model no longer matches the code.          | If you fixed it, follow step 3 of "Update it". If not, find out why.                                                               |
| `replay ...` with `real code disagrees`     | The real code and the model part at the named state.               | Read the steps and the expected and received values in the named file. The model predicted "expected". Decide which side is wrong. |
| `findings repaired ...` or `as written ...` | The model breaks a rule.                                           | Replay that `tlc.txt`, as below.                                                                                                   |
| `control ...`                               | A broken variant is no longer caught.                              | The rule or the variant lost its force. Restore it. Do not delete the control.                                                     |
| `rare ...` or `every step replayed`         | No replay reaches a step of the model.                             | Restore the path to it, or add a rule to `RARE_STEPS` that TLC breaks on that step.                                                |
| anything with `did not run`                 | The replay itself crashed.                                         | Read the named file. It says nothing about the code.                                                                               |

To tell a real bug from a modeling error, replay the counterexample on the real code:

```sh
bun verify/transactions-queue/check.ts --replay TLC_OUTPUT
```

`TLC_OUTPUT` is any `tlc.txt` under the folder that the check prints last. `real code agrees` means the real code reaches the same bad state: it is a real bug. `real code disagrees` means the model is wrong, or your change moved the code away from it. A `findings repaired` path assumes the six repairs, so it can also disagree because of one of them.

Never weaken a rule, raise a guard or delete a control to get a pass. If the current code breaks a rule, report the steps.

## Update it

1. Change the action whose tags name the changed code. One action is one event with all the promise continuations that it starts, because they run before the next event.
2. For a new rule or a new guard in the code, add a broken variant to `Breaks` and an entry to `CONTROLS` in `check.ts`. Confirm that TLC catches it and that the real code leaves its path.
3. When you fix a finding, model the code as you wrote it, without the `Fixed` test. Remove the entry from `Fixes` and `FINDINGS`. Add a `Breaks` variant that puts the bug back and an entry to `CONTROLS`. Before you commit, replay that control's `tlc.txt` on the code from before the fix. It must say `real code agrees`. Then move the bug in this file from open to fixed.
4. For a new bug that you do not fix now, add a `Fixes` entry that models the repair and an entry to `FINDINGS`. The other rules must hold with it on.
5. For a new step, update `RegisterOperations.view.mjs`, and `onPage` or `onServer` in `replay/session.ts`.
6. Run the check until only open findings fail, then run `bun run format:check` and `bun run lint`.
7. Move the sync commit in this file forward only after you confirm that the model describes the code at the new commit. A passing check alone does not confirm that.

## Bounds

One Account, up to three imported rows and two new ones, Categories A and B, and two Transfer Accounts, of which one holds a matching import. Each step below can happen up to the given number of times, in any order. Everything can be refused, up to the given number.

| Config                       | Bounds                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `RegisterOperations`         | 2 rows: 1 approval, 2 picks with a Transfer, 1 Undo, 1 refusal, 1 late answer, page close                                  |
| `RegisterOperationsBulk`     | 2 rows: 1 approval, 1 pick, 1 bulk action, 1 Undo, 1 filter change, 1 refusal, page close                                  |
| `RegisterOperationsSelect`   | 2 rows: 2 bulk actions, 3 ticks, 2 Select visits, 1 filter change, 1 refusal, page close                                   |
| `RegisterOperationsHeld`     | 2 rows, Unapproved filter: 1 approval, 1 pick, 1 edit, 1 bulk action, 1 Undo, 1 grouping change, 1 refusal                 |
| `RegisterOperationsSections` | 3 rows in two sections: 1 approval, 1 pick, 1 edit, 1 bulk action, 1 filter change, 1 refusal                              |
| `RegisterOperationsCreate`   | 1 row: 2 identical new Transactions, 1 edit, 1 Review, 2 filter changes, 2 refusals, 1 late answer, page close             |
| `RegisterOperationsTriage`   | 3 rows: the sheet opened twice, 3 taps on cards with both Transfers, 1 refusal, page close                                 |
| `RegisterOperationsCards`    | 2 rows: 1 approval, the sheet opened once, 2 taps on cards, 1 refusal, page close                                          |
| `RegisterOperationsMixed`    | 3 rows and every kind of step, mostly twice. Random runs on the real code only, because it is too large to search in full. |

Every step uses up a bound, so a run always ends. The rules say nothing about an unbounded session.

## Not covered

- The editor form. A stand-in saves drafts and splits. Its lanes, checks and questions before it replaces a Transfer or a split are out, and so is saving a kept draft over a row that became one.
- The register for all Accounts, where both sides of a Transfer show.
- Results that the Convex client still has cached: going back to a filter, reopening the sheet, or repeating a lookup before the next transition.
- Suggestions, remembered Categories, cleared state, deletion, matching, bank changes, search, the Uncategorized filter, and lists longer than one page.
- Two refused picks when the sheet closes. `close` names only the first one.
- The 250 ms pause after a new card is not in the model. Every replay also taps too early and expects no effect.
- Focus, receipts, messages, reconnects and how the page looks.
