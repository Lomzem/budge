---
name: verify-budget-queue
description: 'Check the Assigned edit queue on the budget page (BudgetMonth) against a TLA+ model and the real code. Use when a change touches src/lib/features/budget/budget.svelte.ts, assignment-editor.svelte.ts, assignment intents in money.ts, setAssigned, moveMoney or applyPlan in convex/budget, or the convex and convex-svelte versions, and when a queued, relative, refused, undone or month-switched assignment misbehaves.'
---

# Verify the budget assignment queue

`BudgetMonth` lets the user type an Assigned amount while other money changes are still in flight. It queues the edit, then works it out and saves it later. Clicks, server answers, refusals and month switches can arrive in many orders, and a bad order changes the user's money.

The TLA+ model in `verify/budget-queue/BudgetQueue.tla` covers one `BudgetMonth` and one server. TLC tries every order inside the bounds below. The check then replays model runs on the real `BudgetMonth`, the real Convex client and the real Convex functions, with only the network scripted.

## Does my change touch it?

Sync commit: `ff36209`. At this commit the model was last confirmed to describe the code.

```sh
git diff ff36209 -- src/lib/features/budget/budget.svelte.ts src/lib/features/budget/assignment-editor.svelte.ts src/lib/features/budget/domain/budget.ts src/lib/shared/domain/money.ts convex/budget/functions.ts convex/budget/model.ts package.json bun.lock
```

Compare the diff with this list. If it changes a listed function, or a `convex`, `convex-svelte` or `svelte` version, run the check.

| File                                                  | Covered functions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/lib/features/budget/budget.svelte.ts`            | `view`, `#destroy`, `#watchMonth`, `#arrive`, `#flushQueuedIn`, `setMonth`, `#recordUndo`, `#isPending`, `#hasSaveInFlight`, `#hasPendingMonthMutation`, `submitAssignment`, `#refusedAsSet`, `#refuse`, `cancelQueued`, `#assignedIn`, `#currentView`, `#savedAssigned`, `retry`, `restore`, `#bumpEpoch`, `#optimistic`, `#optimisticBatch`, `#saveAssigned`, `#adjustPending`, `#resolveAmount`, `#applyQueued`, `#scheduleQueuedRetry`, `#resolveOffMonthQueued`, `#flushQueued`, `#clearPriorRefusals`, `#runPendingMutation`, `#runBudgetMutation`, `moveMoney`, `#expectedFor`, `applyPlan`, `#isStaleHistory`, `#discardStaleHistory`, `#handleHistoryFailure`, `#stepHistory`, `undo`, `redo` |
| `src/lib/features/budget/assignment-editor.svelte.ts` | `#submit`, `restore`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/lib/features/budget/domain/budget.ts`            | `applyAssignedDelta`, and the current-month guard in `applyAssignedBatch`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/lib/shared/domain/money.ts`                      | `applyAssignmentIntent`, `composeAssignmentIntent`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `convex/budget/functions.ts`                          | `setAssigned`, `moveMoney`, `applyPlan`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `convex/budget/model.ts`                              | `writeAssigned`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `node_modules/convex/src/browser/sync/`               | `client.ts`, `request_manager.ts`, `optimistic_updates_impl.ts`: the order of refusals, transitions and optimistic updates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `node_modules/convex-svelte/dist/client.svelte.js`    | `useQuery`: `lastResult`, `isStale`, `syncResult`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Each action in `BudgetQueue.tla` has tags such as `\* ctl:677 #flushQueued` that name its line. `SOURCES` in `verify/budget-queue/check.ts` maps the three-letter code to the file.

## Run it

```sh
bun install --frozen-lockfile
bun verify/budget-queue/check.ts
```

The check takes about 30 seconds. It needs `mise`, which supplies the pinned Java and TLC. It exits 0 and prints `ok` on every line at the sync commit. Every rule holds in every config that lists it, and every broken variant is caught.

Read each TLC result with the `/statechart` skill. The model is `verify/budget-queue/BudgetQueue.tla`, the configs are the `.cfg` files beside it, and the plain-English view is `BudgetQueue.view.mjs`. `BudgetQueueChart.cfg` is small enough to draw in full. The other configs exceed the chart size, so read their report.

## What it promises

| Rule                     | Promise                                                                                                          | Harm when it breaks                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `SingleConsumption`      | A queued edit is sent at most once.                                                                              | `+2` is added twice.                                                     |
| `ConfirmedBase`          | A queued edit is worked out from the amount the server holds.                                                    | The save silently overwrites another amount.                             |
| `NoSilentRebase`         | A relative edit typed on an amount that the server refused is never added to the older amount.                   | $10, then $50 refused, then `+2` stores $12, and "Not saved" disappears. |
| `EpochValidity`          | A month read that began before a newer change to the row never decides what to save.                             | A save can use an old amount.                                            |
| `RefusalOwnership`       | An operation never clears a refusal that appeared after it began.                                                | "Not saved" disappears and the user thinks the edit was saved.           |
| `MonthCategoryIsolation` | An edit is saved in the month it was typed in, and history stays with its month.                                 | Money lands in the wrong month.                                          |
| `ReceiptAccuracy`        | Undo and redo hold the before and after amounts that the server returned.                                        | Undo restores an amount that was never there.                            |
| `GuardedUndo`            | A plan, undo or redo never overwrites an amount other than the one it expected.                                  | Undo erases a change made elsewhere.                                     |
| `SilentAfterDestroy`     | No queued edit is sent after the page closes.                                                                    | The budget changes after the user left.                                  |
| `NoLostEdit`             | Every typed edit was sent, is still queued, is part of an amount shown as Not saved, or was dropped by the user. | An edit vanishes.                                                        |
| `NoStrandedEdit`         | A queued edit always has something on its way that will send it.                                                 | An edit stays queued forever.                                            |
| `NoDeadlock`             | The page never stops with work left to do.                                                                       | The same, for any kind of work.                                          |

## Findings

No finding is open at the sync commit. A broken variant in `CONTROLS` puts each fixed bug back.

The model found two bugs, both breaks of `ConfirmedBase`, and `2e3117d` fixed them:

- `FlushDuringSave`: type an amount in A, move money from A to B, then type `+2` in A. The server saves the typed amount and refuses the move. The page hears the refusal first, because Convex resolves a refused mutation before the transition that carries the earlier save. The old `#flushQueued` then added 2 to the amount from before the typed save. Now it waits while `#hasSaveInFlight`, and `#saveAssigned` flushes when its save ends. `NoFlushAfterSave` removes that second half and strands the edit.
- `TrustReopenedMonth`: move money from A to B, type `+2` in A, then press Next and Previous before the month reloads. `useQuery` shows its old result for the month and calls it current, so `#savedAssigned` returned an amount from before the move. Now `#currentView` also asks the open subscription whether it has an answer.

A review found a third bug, which the model allowed because no rule covered it. `ff36209` fixed it, and `NoSilentRebase` now covers it. The amount on screen after a refusal is the refused one, so a relative edit belongs to that amount:

- `FlushDeltaAfterRefusal`: type $50 over $10, then type `+2` while the save is in flight. The server refuses $50. The old code added 2 to $10, saved $12 and cleared "Not saved". Now `#refuse` adds the queued edit to the refused amount. The row shows $52 as Not saved, and Retry sends $52.
- `QueueDeltaOnRefusal`: after a refused $50, move money and type `+2` before the move ends. The old code queued `+2` alone and later added it to the saved amount. Now `submitAssignment` starts from the refused amount and queues $52.
- `DropDeltaOnRefusal` was never in the code. It discards the queued edit at the refusal, and `NoLostEdit` catches it.

## Read a failure

One bug often fails several lines. Read the `real code against X` lines first, because they name the bug.

| Line that fails                           | Meaning                                                            | Next step                                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `code references`                         | Code moved, or a tagged line is gone.                              | If it only moved, update the tag. If it is gone or its behaviour changed, update the action.                                       |
| `real code against X` with `HAS THIS BUG` | The real code follows the path of broken variant X to its bad end. | This is a real bug. Fix the product code.                                                                                          |
| `replay ...` with `real code disagrees`   | The real code and the model part at the named state.               | Read the steps and the expected and received values in the named file. The model predicted "expected". Decide which side is wrong. |
| `as written ...`                          | The model breaks a rule.                                           | Replay that `tlc.txt`, as below.                                                                                                   |
| `control ...`                             | A broken variant is no longer caught.                              | The rule or the variant lost its force. Restore it. Do not delete the control.                                                     |
| anything with `did not run`               | The replay itself crashed.                                         | Read the named file. It says nothing about the code.                                                                               |

To tell a real bug from a modeling error, replay the counterexample on the real code:

```sh
bun verify/budget-queue/check.ts --replay TLC_OUTPUT
```

`TLC_OUTPUT` is any `tlc.txt` under the folder that the check prints last. `real code agrees` means the real code reaches the same bad state: it is a real bug. `real code disagrees` means the model is wrong, or your change moved the code away from it.

`EpochValidity` is the exception. Without the epoch check, the page and the saved amounts look the same inside these bounds, because Convex answers in order. Only the `code references` line guards that check in the real code. If it reports the `#mutationEpoch` line as gone, treat that as a break of `EpochValidity`.

Never weaken a rule, raise a guard or delete a control to get a pass. If the current code breaks a rule, report the steps.

## Update it

1. Change the action whose tags name the changed code. Keep one action per uninterrupted stretch of code: an `await` ends the action.
2. For a new rule or a new guard in the code, add a broken variant to `Breaks` and an entry to `CONTROLS` in `check.ts`. Confirm that TLC catches it and that the real code leaves its path. If the page cannot show the difference, set `looksTheSame` and tag the guarding line.
3. When you fix a bug that the model found, model the code as you wrote it, without a `Variant` test. Add a `Breaks` variant that puts the bug back and an entry to `CONTROLS`. Before you commit, replay that control's `tlc.txt` on the code from before the fix. It must say `real code agrees`.
4. When a step or label changes, update `BudgetQueue.view.mjs`. For a new user action, also update `stepBetween` in `replay/trace.ts` and `act` in `replay/trace.replay.ts`.
5. Run the check until every line is `ok`, then run `bun run format:check` and `bun run lint`.
6. Move the sync commit in this file forward only after you confirm that the model describes the code at the new commit. A passing check alone does not confirm that.

## Bounds

Two months, two categories, amounts chosen so that a wrong base changes the result. A plan changes one row. Each step below can happen up to the given number of times, in any order.

| Config               | Bounds                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `BudgetQueue`        | On one row: 2 edits, 1 move, 2 month switches, 1 refusal, 1 failed read, 1 Escape, 1 Retry, page close |
| `BudgetQueueRows`    | On two rows: 2 edits, 1 move, 2 month switches, 1 refusal, 1 failed read                               |
| `BudgetQueueReads`   | 1 edit, 2 moves, 2 month switches, 1 refusal, 1 failed read                                            |
| `BudgetQueueHistory` | 1 edit, 1 move, 1 plan, 2 undo or redo steps, 1 refusal, 1 write by another client                     |

Because every step uses up a bound, `NoDeadlock` and `NoStrandedEdit` show that each bounded run can finish. They do not prove progress for an unbounded session. In `BudgetQueue` the page can always close, which hides deadlocks, so the other three configs carry `NoDeadlock`.

## Not covered

- `cover`, `assignNeeded` and `fundTargets` on their own. They share `#runPendingMutation` with `moveMoney`.
- `ConfirmedBase` while another client writes the same row. `setAssigned` makes no promise there, so `BudgetQueueHistory` leaves the rule out.
- Parsing typed text, amount limits, day changes, category deletion, hidden and credit-card rows, and the rest of the month projection.
- Reconnects, a failed read of the month on screen, retry delays, and the history limit. The model assumes that the server has acknowledged a failed read's dropped subscription before the retry fires.
- The `#hasSaveInFlight` test in `retry`, and undo or a plan on a reopened month that has not reloaded. The model describes both, but no config reaches a state where they matter. `budget.test.ts` covers retry and undo.
- Error messages, undo notices and how the page looks.
