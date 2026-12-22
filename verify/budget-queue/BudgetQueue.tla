---------------------------- MODULE BudgetQueue ----------------------------
(***************************************************************************)
(* One BudgetMonth controller, the convex-svelte query adapter and Convex  *)
(* client under it, and the budget mutations on the server.                *)
(*                                                                         *)
(* A comment line such as `ctl:677 #flushQueued` names the code below it.  *)
(* The text after the line number stands on that line. check.ts tests that.*)
(*   ctl  src/lib/features/budget/budget.svelte.ts                         *)
(*   inp  src/lib/features/budget/assigned-input.svelte                    *)
(*   dom  src/lib/features/budget/domain/budget.ts                         *)
(*   mon  src/lib/shared/domain/money.ts                                   *)
(*   srv  convex/budget/functions.ts                                       *)
(*   mod  convex/budget/model.ts                                           *)
(* and in node_modules, convex 1.48.0 and convex-svelte 0.15.1 (patched):  *)
(*   cli  convex/src/browser/sync/client.ts                                *)
(*   req  convex/src/browser/sync/request_manager.ts                       *)
(*   opt  convex/src/browser/sync/optimistic_updates_impl.ts               *)
(*   ada  convex-svelte/dist/client.svelte.js                              *)
(*                                                                         *)
(* One action is one run of JavaScript between two awaits. An operator     *)
(* that takes and returns a state s is a synchronous call inside a step.   *)
(***************************************************************************)
EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
    None, Conflict, Failed,
    Variant,          \* {} is the code as written. See Breaks.
    Editable,         \* the categories the user types into
    MaxEdits, MaxMoves, MaxPlans, MaxHistory, MaxSwitches,
    MaxRefusals, MaxReadFailures, MaxRestores, MaxRetries,
    MaxOutsideWrites, \* writes by another client, such as the agent API
    MayDestroy

Breaks == {
    "NoEpochCheck", "ResolveWhilePending", "FlushBeforeDecrement",
    "ClearAnyRefusal", "ClientReceipt", "NoExpectedGuard",
    "KeepQueueOnDispatch", "SaveUnderViewedMonth", "NoDestroyCheck",
    "NoReadRetry", "DropDeltaOnFailedRead", "FlushDuringSave",
    "NoFlushAfterSave", "TrustReopenedMonth", "FlushDeltaAfterRefusal",
    "DropDeltaOnRefusal", "QueueDeltaOnRefusal" }
ASSUME Variant \subseteq Breaks

On(change) == change \in Variant

Months == {"October", "November"}
\* dom:1188 budget.month !== monthOf(today)
\* Only this month gets an optimistic projection.
Today == "October"
Cats == {"A", "B"}
Keys == Months \X Cats
MonthOf(k) == k[1]
CatOf(k) == k[2]
InOrder == <<"A", "B">>

Start == 100
MoveAmount == 10
PlanAmount == 300
SetAmount(edit) == 1000 * edit
DeltaAmount(edit) == edit

VARIABLES
    month,      \* #month
    seen,       \* what #query.data returns: [month, rows]; stale when its month differs
    last,       \* state.lastResult, a structuredClone, so confirmed values are lost
    asked,      \* month subscriptions the server has not answered, oldest first
    remote,     \* the last server answer for each subscribed month
    local,      \* OptimisticQueryResults: answers with optimistic updates on top
    pending,    \* #pendingBudgetMutations
    queued,     \* #queuedAssignments
    edits,      \* #assignmentEdits
    epoch,      \* #mutationEpoch
    timers,     \* #queuedRetries
    reads,      \* #resolveOffMonthQueued calls waiting on #client.query
    undo, redo, \* #undoStacks, #redoStacks
    applying,   \* #applyingPlanCount
    destroyed,  \* #destroyed
    calls,      \* mutations the client has not seen complete, in request order
    ready,      \* promise continuations and microtasks to run before anything else
    server,     \* the assignments table
    budgets,    \* how many of each bounded event have happened
    facts       \* what happened, for the properties. No action reads it.

vars == <<month, seen, last, asked, remote, local, pending, queued, edits, epoch,
          timers, reads, undo, redo, applying, destroyed, calls, ready, server,
          budgets, facts>>

State == [month |-> month, seen |-> seen, last |-> last, asked |-> asked,
          remote |-> remote, local |-> local, pending |-> pending,
          queued |-> queued, edits |-> edits, epoch |-> epoch, timers |-> timers,
          reads |-> reads, undo |-> undo, redo |-> redo, applying |-> applying,
          destroyed |-> destroyed, calls |-> calls, ready |-> ready,
          server |-> server, budgets |-> budgets, facts |-> facts]

\* TLCEval changes no value. It makes TLC print functions in full.
Become(s) ==
    /\ month' = s.month /\ seen' = TLCEval(s.seen) /\ last' = TLCEval(s.last)
    /\ asked' = s.asked /\ remote' = TLCEval(s.remote) /\ local' = TLCEval(s.local)
    /\ pending' = TLCEval(s.pending) /\ queued' = TLCEval(s.queued) /\ edits' = TLCEval(s.edits)
    /\ epoch' = TLCEval(s.epoch) /\ timers' = s.timers /\ reads' = TLCEval(s.reads)
    /\ undo' = s.undo /\ redo' = s.redo /\ applying' = s.applying
    /\ destroyed' = s.destroyed /\ calls' = s.calls /\ ready' = s.ready
    /\ server' = TLCEval(s.server) /\ budgets' = s.budgets /\ facts' = s.facts

Spend(s, event) == [s EXCEPT !.budgets[event] = @ + 1]

(***************************************************************************)
(* The Convex client and the Svelte adapter.                               *)
(* A row is [shown, confirmed]. `confirmed` is the #confirmedAssigned      *)
(* entry for that row object, or None when the row has no entry.           *)
(***************************************************************************)
Plain(rows) == [c \in Cats |-> [shown |-> rows[c].shown, confirmed |-> None]]
Answer(s, m) == [c \in Cats |-> [shown |-> s.server[<<m, c>>], confirmed |-> None]]

NewAmount(call, c, assigned) ==
    IF call.kind = "move"
    THEN assigned + (IF c = "A" THEN -MoveAmount ELSE MoveAmount)
    ELSE call.amounts[c]

\* ctl:508 optimisticUpdate: (store)
\* ctl:548 optimisticUpdate: (store)
\* dom:1227 applyAssignedDelta
Project(rows, call) ==
    LET bases == call.bases IN
    CASE bases = None -> rows
      [] bases = Conflict ->
           IF call.kind /= "save" THEN rows
           ELSE [c \in Cats |->
                   IF c \in call.cats /\ rows[c].confirmed /= None
                   THEN [shown |-> rows[c].confirmed, confirmed |-> None]
                   ELSE rows[c]]
      [] OTHER ->
           IF \E c \in call.cats : rows[c].shown /= bases[c] THEN rows
           ELSE [c \in Cats |->
                   IF c \in call.cats
                   THEN [shown |-> NewAmount(call, c, rows[c].shown), confirmed |-> bases[c]]
                   ELSE rows[c]]

RECURSIVE ProjectAll(_, _, _)
ProjectAll(rows, inFlight, m) ==
    IF inFlight = <<>> THEN rows
    ELSE ProjectAll(IF Head(inFlight).month = m THEN Project(rows, Head(inFlight)) ELSE rows,
                    Tail(inFlight), m)

ReadsMonth(s, m) == \E c \in Cats : s.reads[<<m, c>>] /= None
Subscribed(s, m) == (~s.destroyed /\ s.month = m) \/ ReadsMonth(s, m)

RECURSIVE Without(_, _)
Without(list, gone) ==
    IF list = <<>> THEN <<>>
    ELSE IF Head(list) \in gone THEN Without(Tail(list), gone)
    ELSE <<Head(list)>> \o Without(Tail(list), gone)

InSeq(list, x) == \E i \in 1..Len(list) : list[i] = x

\* Subscriptions share one entry per month. A new one waits for the server.
Resubscribe(s) ==
    LET gone == {m \in Months : ~Subscribed(s, m)}
        kept == Without(s.asked, gone)
        new(m) == Subscribed(s, m) /\ s.remote[m] = None /\ ~InSeq(kept, m)
        add(m) == IF new(m) THEN <<m>> ELSE <<>>
    IN [s EXCEPT !.remote = [m \in Months |-> IF m \in gone THEN None ELSE @[m]],
                 !.asked = kept \o add("October") \o add("November")]

\* ada:81 structuredClone(dataFromServer)
\* ctl:238 #watchMonth
\* The adapter keeps a copy, and #watchMonth queues #arrive as a microtask.
Notify(s) ==
    LET m == s.month
        rows == s.local[m]
        woken == \E c \in Cats : s.queued[<<m, c>>] /= None /\ s.pending[<<m, c>>] = 0
    IN IF s.destroyed \/ rows = None THEN s
       ELSE [s EXCEPT !.seen = [month |-> m, rows |-> rows],
                      !.last = [month |-> m, rows |-> TLCEval(Plain(rows))],
                      !.ready = IF woken THEN @ \o <<[what |-> "arrive", month |-> m]>> ELSE @]

\* cli:566 notifyOnQueryResultChanges
\* opt:172 ingestQueryResultsFromServer
\* A month without a server answer drops out,
\* and the adapter hears nothing about it.
Ingest(s) ==
    LET rebuilt(m) == IF s.remote[m] = None THEN None ELSE ProjectAll(s.remote[m], s.calls, m)
    IN Notify([s EXCEPT !.local = [m \in Months |-> rebuilt(m)]])

\* cli:917 enqueueMutation
\* Apply the optimistic update, then send the request.
Send(s, call) ==
    LET before == s.local[call.month]
        after == IF before = None THEN None ELSE Project(before, call)
        sent == [s EXCEPT !.calls = Append(@, call), !.local[call.month] = after]
    IN IF after = before THEN sent ELSE Notify(sent)

(***************************************************************************)
(* BudgetMonth.                                                            *)
(***************************************************************************)
\* ctl:162 readonly view
\* The page has a result for the month it is on, and the adapter calls it current.
Ready(s) == s.seen.month = s.month

\* ctl:462 #currentView(month: string)
\* ctl:267 isAnswered: () => subscription.getCurrentValue()
\* The adapter also calls its old copy of a reopened month current.
\* Only the client's own local result says that the open subscription has an answer.
Current(s) ==
    Ready(s) /\ (On("TrustReopenedMonth") \/ s.local[s.month] \notin {None, Failed})

\* ctl:456 #assignedIn
AssignedIn(row) ==
    IF row.confirmed = None THEN row.shown ELSE row.confirmed

\* ctl:468 #savedAssigned
Saved(s, k) ==
    IF ~Current(s) \/ s.month /= MonthOf(k) THEN None
    ELSE AssignedIn(s.seen.rows[CatOf(k)])

\* ctl:390 #hasSaveInFlight(month: string
\* ctl:576 adjustCount(this.#savesInFlight, key, 1)
\* A save counts until its continuation runs, also when a later save replaced its edit.
SaveInFlight(s, k) ==
    LET saves(call) == call.kind = "save" /\ call.month = MonthOf(k) /\ CatOf(k) \in call.cats
    IN \/ \E i \in 1..Len(s.calls) : saves(s.calls[i])
       \/ \E i \in 1..Len(s.ready) : s.ready[i].what = "call" /\ saves(s.ready[i].call)

\* ctl:386 #isPending
Pending(s, k) == s.pending[k] > 0
Saving(s, k) == s.edits[k] /= None /\ s.edits[k].status = "saving"

\* ctl:495 #optimistic(
\* ctl:534 #optimisticBatch(
\* The part that runs before the call: which confirmed values the projection expects to find.
Bases(s, m, cats, batch) ==
    IF ~Current(s) \/ s.month /= m \/ m /= Today THEN None
    ELSE IF \E c \in cats : Pending(s, <<m, c>>) \/ Saving(s, <<m, c>>)
         THEN IF batch THEN None ELSE Conflict
         ELSE [c \in cats |-> AssignedIn(s.seen.rows[c])]

Call(s, kind, m, cats, amounts, expected, bases, prior, record) ==
    [id |-> s.budgets.calls + 1, kind |-> kind, month |-> m, cats |-> cats,
     amounts |-> TLCEval(amounts), expected |-> TLCEval(expected),
     bases |-> TLCEval(bases), prior |-> TLCEval(prior),
     record |-> record, status |-> "sent", receipt |-> None,
     shownBefore |-> TLCEval([c \in cats |-> s.seen.rows[c].shown])]

ClearTimer(s, k) == [s EXCEPT !.timers = @ \ {k}]
BumpEpoch(s, keys) ==
    [s EXCEPT !.epoch = [k \in Keys |-> IF k \in keys THEN @[k] + 1 ELSE @[k]]]
AdjustPending(s, keys, by) ==
    [s EXCEPT !.pending = [k \in Keys |-> IF k \in keys THEN @[k] + by ELSE @[k]]]

\* ctl:565 #saveAssigned
\* Up to its await.
SaveAssigned(s, k, amount) ==
    IF Pending(s, k) /\ ~On("ResolveWhilePending") THEN s
    ELSE LET target == IF On("SaveUnderViewedMonth") THEN <<s.month, CatOf(k)>> ELSE k
             c == CatOf(k)
             call == Call(s, "save", MonthOf(target), {c}, [x \in {c} |-> amount], None,
                          Bases(s, MonthOf(target), {c}, FALSE), None, None)
             emptied == IF On("KeepQueueOnDispatch") THEN s ELSE [s EXCEPT !.queued[k] = None]
             edit == [call |-> call.id, amount |-> amount, status |-> "saving"]
         IN Send(Spend(BumpEpoch([ClearTimer(emptied, k) EXCEPT !.edits[target] = edit],
                                 {target}), "calls"),
                 call)

\* ctl:594 #resolveAmount
\* mon:158 applyAssignmentIntent
Resolve(intent, current) ==
    CASE intent.kind = "set" -> intent.amount
      [] current = None -> None
      [] OTHER -> current + intent.amount

\* mon:163 composeAssignmentIntent
Compose(prior, next) ==
    IF prior = None \/ next.kind = "set" THEN next
    ELSE [kind |-> prior.kind, amount |-> prior.amount + next.amount,
          from |-> prior.from \cup next.from, for |-> prior.for,
          over |-> IF prior.kind = "set" THEN {} ELSE prior.over \cup next.over]

\* ctl:435 #refusedAsSet(key: string)
\* A refused amount is still on screen, so the next relative edit adds to it.
RefusedAsSet(s, k) ==
    IF s.edits[k] = None \/ On("QueueDeltaOnRefusal") THEN None
    ELSE IF s.edits[k].status /= "refused" THEN None
    ELSE [kind |-> "set", amount |-> s.edits[k].amount, from |-> {}, for |-> k, over |-> {}]

\* ctl:440 #refuse(key: string
\* A relative edit queued behind the save joins the refused amount and is not sent.
Refuse(s, k, call) ==
    LET intent == s.queued[k]
        relative == intent /= None /\ intent.kind = "delta" /\ ~On("FlushDeltaAfterRefusal")
        joins == relative /\ ~On("DropDeltaOnRefusal")
    IN [s EXCEPT !.queued[k] = IF relative THEN None ELSE @,
                 !.edits[k] = [@ EXCEPT !.amount = IF joins THEN @ + intent.amount ELSE @,
                                        !.status = "refused"],
                 !.facts.refusedSaves = @ \cup {call.id},
                 !.facts.joined = IF joins THEN @ \cup intent.from ELSE @]

\* ctl:599 #applyQueued
ApplyQueued(s, k, intent, current) ==
    LET next == Resolve(intent, current)
        refused == s.edits[k] /= None /\ s.edits[k].status = "refused"
        sends == current = None \/ next /= current \/ refused
        restores == current /= None /\ refused /\ next = current
        usesCurrent == intent.kind = "delta" \/ ~sends \/ restores
        noted == [s EXCEPT
            !.facts.sentTwice = @ \/ intent.from \cap s.facts.delivered /= {},
            !.facts.delivered = @ \cup intent.from,
            !.facts.wrongBase = @ \/ (usesCurrent /\ current /= None /\ current /= s.server[k]),
            !.facts.rebased = @ \/ intent.over \cap s.facts.refusedSaves /= {},
            !.facts.sentAfterDestroy = @ \/ s.destroyed]
        sent == SaveAssigned(noted, k, next)
        strayed == sends /\ sent.calls /= noted.calls
                   /\ sent.calls[Len(sent.calls)].month /= MonthOf(intent.for)
    IN IF next = None THEN s
       ELSE IF restores THEN [noted EXCEPT !.edits[k] = None]
       ELSE IF sends THEN [sent EXCEPT !.facts.strayed = @ \/ strayed]
       ELSE noted

\* ctl:643 #resolveOffMonthQueued
\* Up to its await. client.query answers from the local results when it has them, and fails at once while a failed answer lingers there.
StartRead(s, k) ==
    LET m == MonthOf(k)
        held == s.local[m]
        read == [epoch |-> s.epoch[k], failed |-> held = Failed,
                 found |-> IF held \in {None, Failed} THEN None ELSE held[CatOf(k)]]
        started == AdjustPending([s EXCEPT !.reads[k] = read], {k}, 1)
    IN IF held = None THEN Resubscribe(started)
       ELSE [started EXCEPT !.ready = Append(@, [what |-> "read", key |-> k])]

\* ctl:677 #flushQueued
\* ctl:678 if (this.#destroyed || this.#isPending(month, categoryId)) return;
\* ctl:679 if (this.#hasSaveInFlight(month, categoryId)) return;
\* ctl:688 this.#queuedAssignments.delete(key);
FlushQueued(s, k) ==
    IF \/ s.destroyed /\ ~On("NoDestroyCheck")
       \/ Pending(s, k)
       \/ SaveInFlight(s, k) /\ ~On("FlushDuringSave")
    THEN s
    ELSE LET quiet == ClearTimer(s, k)
             intent == s.queued[k]
             current == Saved(s, k)
         IN IF intent = None THEN quiet
            ELSE IF intent.kind = "delta" /\ current = None THEN StartRead(quiet, k)
            ELSE ApplyQueued(IF On("KeepQueueOnDispatch") THEN quiet
                             ELSE [quiet EXCEPT !.queued[k] = None],
                             k, intent, current)

RECURSIVE FlushEach(_, _, _, _)
FlushEach(s, m, cats, order) ==
    IF order = <<>> THEN s
    ELSE FlushEach(IF Head(order) \in cats THEN FlushQueued(s, <<m, Head(order)>>) ELSE s,
                   m, cats, Tail(order))

\* ctl:277 #flushQueuedIn
FlushQueuedIn(s, m) == FlushEach(s, m, {c \in Cats : s.queued[<<m, c>>] /= None}, InOrder)

\* ctl:700 #runPendingMutation
\* ctl:488 #bumpEpoch
\* ctl:590 #adjustPending
\* Up to its await.
RunPendingMutation(s, kind, m, cats, amounts, expected, record) ==
    LET keys == {m} \X cats
        refusal(c) == LET e == s.edits[<<m, c>>]
                      IN IF e /= None /\ e.status = "refused" THEN e ELSE None
        call == Call(s, kind, m, cats, amounts, expected,
                     Bases(s, m, cats, kind /= "move"),
                     [c \in cats |-> refusal(c)], record)
    IN Send(Spend(AdjustPending(BumpEpoch(s, keys), keys, 1), "calls"), call)

\* ctl:394 #hasPendingMonthMutation
MonthBusy(s, m) ==
    \E c \in Cats : LET k == <<m, c>>
                    IN Pending(s, k) \/ Saving(s, k) \/ s.queued[k] /= None

\* ctl:355 #recordUndo
RecordUndo(s, call) ==
    LET receipt == IF On("ClientReceipt")
                   THEN [c \in call.cats |->
                           [before |-> call.shownBefore[c],
                            after |-> NewAmount(call, c, call.shownBefore[c])]]
                   ELSE call.receipt
        changed == {c \in call.cats : receipt[c].before /= receipt[c].after}
        record == [call |-> call.id, month |-> call.month,
                   entries |-> TLCEval([c \in changed |-> receipt[c]])]
    IN IF changed = {} THEN s
       ELSE [s EXCEPT !.undo[call.month] = Append(@, record), !.redo[call.month] = <<>>]

(***************************************************************************)
(* What the user does.                                                     *)
(***************************************************************************)
Idle == ready = <<>>
CanAct == Idle /\ ~destroyed /\ seen.month = month      \* a stale page is inert

\* inp:138 function submit
\* ctl:408 submitAssignment
\* ctl:420 (composed.kind === 'delta' && this.#hasSaveInFlight(month, categoryId));
\* A relative edit reaches the queue only while the row is busy. Otherwise the input
\* sends the total that it shows. After a refusal that is the refused amount plus the edit.
\* `over` holds the save whose amount was on screen when a relative edit was typed.
EnterAssignment(c, kind) ==
    LET k == <<month, c>>
        n == budgets.edits + 1
        intent == [kind |-> kind, from |-> {n}, for |-> k,
                   amount |-> IF kind = "set" THEN SetAmount(n) ELSE DeltaAmount(n),
                   over |-> IF kind = "set" \/ edits[k] = None THEN {} ELSE {edits[k].call}]
        s == Spend(State, "edits")
        held == queued[k]
        prior == IF held = None THEN RefusedAsSet(s, k) ELSE held
        next == Compose(prior, intent)
        replaced == IF held = None THEN {} ELSE held.from \ next.from
        waits == \/ Pending(s, k)
                 \/ next.kind = "delta" /\ SaveInFlight(s, k) /\ ~On("FlushDuringSave")
        waiting == [s EXCEPT !.queued[k] = next, !.facts.dropped = @ \cup replaced]
    IN /\ CanAct /\ c \in Editable /\ budgets.edits < MaxEdits
       /\ IF On("ResolveWhilePending") /\ kind = "delta"
          THEN Pending(s, k) /\ Become(ApplyQueued(s, k, intent, seen.rows[c].shown))
          ELSE IF ~waits /\ held = None
          THEN /\ next.kind = "set"
               /\ Become(SaveAssigned([s EXCEPT !.facts.delivered = @ \cup {n}], k, next.amount))
          ELSE Become(IF ~Pending(s, k) /\ next.kind = "set" THEN FlushQueued(waiting, k)
                      ELSE waiting)

\* inp:170 function restore
\* ctl:482 restore(
\* ctl:450 cancelQueued(
RestoreAssignment(c) ==
    LET k == <<month, c>>
        s == Spend(ClearTimer(State, k), "restores")
        refused == edits[k] /= None /\ edits[k].status = "refused"
    IN /\ CanAct /\ c \in Editable /\ budgets.restores < MaxRestores
       /\ queued[k] /= None \/ refused
       /\ Become([s EXCEPT !.queued[k] = None,
                           !.edits[k] = IF refused THEN None ELSE @,
                           !.facts.dropped =
                               IF queued[k] = None THEN @ ELSE @ \cup queued[k].from])

\* ctl:472 retry(
RetryRefusedAssignment(c) ==
    LET k == <<month, c>>
        s == Spend(State, "retries")
    IN /\ CanAct /\ c \in Editable /\ budgets.retries < MaxRetries
       /\ edits[k] /= None /\ edits[k].status = "refused"
       /\ ~Pending(s, k) /\ queued[k] = None
       /\ Become(IF ~SaveInFlight(s, k) /\ edits[k].amount = Saved(s, k)
                 THEN [s EXCEPT !.edits[k] = None]
                 ELSE SaveAssigned(s, k, edits[k].amount))

\* ctl:745 async moveMoney
\* ctl:731 #runBudgetMutation
\* cover, assignNeeded and fundTargets take the same path.
MoveMoney ==
    /\ CanAct /\ budgets.moves < MaxMoves
    /\ Become(RunPendingMutation(Spend(State, "moves"), "move", month, Cats, None, None, None))

\* ctl:883 async applyPlan
\* ctl:852 #expectedFor
ApplyPlan ==
    LET expected == [c \in {"A"} |-> AssignedIn(seen.rows[c])]
    IN /\ CanAct /\ Current(State) /\ budgets.plans < MaxPlans /\ applying = 0
       /\ Become(RunPendingMutation([Spend(State, "plans") EXCEPT !.applying = 1],
                                    "plan", month, {"A"}, [c \in {"A"} |-> PlanAmount],
                                    expected, None))

\* ctl:988 #stepHistory
\* ctl:951 #isStaleHistory
\* ctl:962 #discardStaleHistory
\* Up to its await.
StepHistory(kind) ==
    LET stack == IF kind = "undo" THEN undo[month] ELSE redo[month]
        record == stack[Len(stack)]
        cats == DOMAIN record.entries
        target == [c \in cats |-> IF kind = "undo" THEN record.entries[c].before
                                  ELSE record.entries[c].after]
        expected == [c \in cats |-> IF kind = "undo" THEN record.entries[c].after
                                    ELSE record.entries[c].before]
        stale == \E c \in cats : AssignedIn(seen.rows[c]) /= expected[c]
        s == Spend(State, "history")
        popped == SubSeq(stack, 1, Len(stack) - 1)
    IN /\ CanAct /\ Current(State) /\ budgets.history < MaxHistory
       /\ applying = 0 /\ ~MonthBusy(State, month) /\ stack /= <<>>
       /\ Become(IF stale
                 THEN IF kind = "undo" THEN [s EXCEPT !.undo[month] = popped]
                      ELSE [s EXCEPT !.redo[month] = popped]
                 ELSE RunPendingMutation([s EXCEPT !.applying = 1], kind, month, cats,
                                         target, expected, record))

\* ctl:1035 async undo
Undo == StepHistory("undo")
\* ctl:1040 async redo
Redo == StepHistory("redo")

\* ctl:298 setMonth
\* ada:127 const syncResult
\* ada:157 const isStale
\* The adapter reads the local results for the new month. When
\* it finds none, it shows its last result, and that result counts as current when it
\* belongs to the new month.
ChangeMonth ==
    LET next == CHOOSE m \in Months : m /= month
        moved == Resubscribe([Spend(State, "switches") EXCEPT !.month = next])
        shown == IF local[next] /= None THEN [month |-> next, rows |-> local[next]] ELSE last
        s == [moved EXCEPT !.seen = shown,
                           !.last = IF local[next] /= None
                                    THEN [month |-> next, rows |-> Plain(local[next])] ELSE @]
    IN /\ Idle /\ ~destroyed /\ budgets.switches < MaxSwitches /\ local[next] /= Failed
       /\ Become(IF shown.month = next THEN FlushQueuedIn(s, next) ELSE s)

\* ctl:204 #destroy
DestroyController ==
    /\ MayDestroy /\ Idle /\ ~destroyed
    /\ Become(Resubscribe([State EXCEPT !.destroyed = TRUE, !.timers = {}]))

(***************************************************************************)
(* What the server and the network do.                                     *)
(***************************************************************************)
IsNext(i) == /\ calls[i].status = "sent"
             /\ \A j \in 1..(i - 1) : calls[j].status /= "sent"

Conflicts(call) ==
    /\ call.expected /= None
    /\ \E c \in call.cats : server[<<call.month, c>>] /= call.expected[c]

\* srv:61 setAssigned
\* srv:74 moveMoney
\* srv:368 applyPlan
\* mod:350 writeAssigned
\* Each mutation is one transaction. The client hears of a commit through a transition.
CommitMutation ==
    \E i \in 1..Len(calls) :
        LET call == calls[i]
            after(c) == NewAmount(call, c, server[<<call.month, c>>])
            receipt == TLCEval([c \in call.cats |->
                          [before |-> server[<<call.month, c>>], after |-> after(c)]])
        IN /\ Idle /\ IsNext(i)
           /\ ~Conflicts(call) \/ On("NoExpectedGuard")
           /\ Become([State EXCEPT
                !.server = [k \in Keys |->
                              IF MonthOf(k) = call.month /\ CatOf(k) \in call.cats
                              THEN after(CatOf(k)) ELSE @[k]],
                !.calls[i] = [call EXCEPT !.status = "committed", !.receipt = receipt],
                !.facts.receipts = @ \cup {[call |-> call.id, month |-> call.month,
                                            entries |-> receipt]},
                !.facts.overwrote = @ \/ Conflicts(call)])

\* req:137 We can resolve Mutation failures immediately
\* A refused mutation resolves at once, before any transition that carries the commits
\* made ahead of it.
RefuseMutation ==
    \E i \in 1..Len(calls) :
        LET call == calls[i]
            conflict == Conflicts(call) /\ ~On("NoExpectedGuard")
            kept == SelectSeq(calls, LAMBDA other : other.id /= call.id)
            refused == [call EXCEPT !.status = IF conflict THEN "conflict" ELSE "failed"]
            s == IF conflict THEN State ELSE Spend(State, "refusals")
            told == Ingest([s EXCEPT !.calls = kept])
        IN /\ Idle /\ IsNext(i)
           /\ conflict \/ budgets.refusals < MaxRefusals
           /\ Become([told EXCEPT !.ready = Append(@, [what |-> "call", call |-> refused])])

\* A mutation's promise passes through more awaits than a query's, so reads go first.
Settled(s, answered) ==
    LET committed == SelectSeq(s.calls, LAMBDA call : call.status = "committed")
        open == SelectSeq(s.calls, LAMBDA call : call.status /= "committed")
        isDone(k) == s.reads[k] /= None /\ MonthOf(k) \in answered
        told == Ingest([s EXCEPT !.calls = open])
        finished == [i \in 1..Len(committed) |-> [what |-> "call", call |-> committed[i]]]
        readsFor(m, c) == IF isDone(<<m, c>>) THEN <<[what |-> "read", key |-> <<m, c>>]>>
                          ELSE <<>>
        readsDone == readsFor("October", "A") \o readsFor("October", "B")
                     \o readsFor("November", "A") \o readsFor("November", "B")
        failed(m) == m \in answered /\ told.remote[m] = None
        found(k) == IF failed(MonthOf(k)) THEN None ELSE told.local[MonthOf(k)][CatOf(k)]
    IN [told EXCEPT
          !.local = [m \in Months |-> IF failed(m) THEN Failed ELSE @[m]],
          !.reads = [k \in Keys |-> IF isDone(k) THEN [@[k] EXCEPT !.found = found(k),
                                                                  !.failed = failed(MonthOf(k))]
                                    ELSE @[k]],
          !.ready = @ \o readsDone \o finished]

\* Every answered subscription comes back at the transition's one timestamp.
Fresh(answered) == [m \in Months |-> IF remote[m] /= None \/ m \in answered
                                     THEN Answer(State, m) ELSE None]

\* cli:467 case "Transition"
\* req:169 removeCompleted
\* It completes every mutation committed so far and answers a prefix
\* of the subscriptions the server has heard about, so it can predate the newest one.
ReceiveTransition ==
    \E n \in 0..Len(asked) :
        LET answered == {asked[i] : i \in 1..n}
            lingering == \E m \in Months : remote[m] = None /\ local[m] /= None
        IN /\ Idle
           /\ n > 0 \/ lingering \/ \E i \in 1..Len(calls) : calls[i].status = "committed"
           /\ Become(Settled([State EXCEPT !.remote = Fresh(answered),
                                           !.asked = SubSeq(@, n + 1, Len(@))], answered))

\* The same transition with the off-month query failed.
FailOffMonthRead ==
    /\ Idle /\ budgets.readFailures < MaxReadFailures
    /\ asked /= <<>> /\ (Head(asked) /= month \/ destroyed)
    /\ Become(Settled([Spend(State, "readFailures") EXCEPT !.remote = Fresh({}),
                                                           !.asked = Tail(@)], {Head(asked)}))

\* ctl:636 setTimeout
\* The first delay is two seconds. The model
\* assumes that the server has acknowledged the dropped subscription by then.
FireReadRetry ==
    \E k \in timers :
        /\ Idle /\ local[MonthOf(k)] /= Failed
        /\ Become(FlushQueued(ClearTimer(State, k), k))

\* The agent API or a second browser changes an assignment.
OutsideWrite ==
    /\ Idle /\ budgets.outsideWrites < MaxOutsideWrites
    /\ Become([Spend(State, "outsideWrites") EXCEPT !.server[<<Today, "A">>] = @ + 7])

(***************************************************************************)
(* Continuations. They run before the next event, in request order.        *)
(***************************************************************************)
Turn(what) == ready /= <<>> /\ Head(ready).what = what
Took == [State EXCEPT !.ready = Tail(@)]

\* ctl:271 #arrive
Arrive == Turn("arrive") /\ Become(FlushQueuedIn(Took, Head(ready).month))

\* ctl:654 this.#adjustPending([key], -1)
\* ctl:655 if (this.#destroyed || this.#isPending(month, categoryId)) return;
\* ctl:658 if ((this.#mutationEpoch.get(key) ?? 0) !== epoch) {
\* ctl:625 #scheduleQueuedRetry
\* #resolveOffMonthQueued after its await.
ReceiveOffMonthRead ==
    /\ Turn("read")
    /\  LET k == Head(ready).key
            read == reads[k]
            s == Resubscribe(AdjustPending([Took EXCEPT !.reads[k] = None], {k}, -1))
            intent == s.queued[k]
            saved == Saved(s, k)
            current == IF saved /= None THEN saved ELSE AssignedIn(read.found)
            old == read.epoch /= s.epoch[k]
            retried == IF On("DropDeltaOnFailedRead") THEN [s EXCEPT !.queued[k] = None]
                       ELSE IF On("NoReadRetry") \/ s.destroyed THEN s
                       ELSE [s EXCEPT !.timers = @ \cup {k}]
        IN Become(
            IF (s.destroyed /\ ~On("NoDestroyCheck")) \/ Pending(s, k) \/ intent = None THEN s
            ELSE IF old /\ ~On("NoEpochCheck") THEN FlushQueued(s, k)
            ELSE IF read.failed
                 THEN IF saved /= None \/ intent.kind = "set" THEN FlushQueued(s, k) ELSE retried
            ELSE ApplyQueued([s EXCEPT !.queued[k] = IF On("KeepQueueOnDispatch") THEN @ ELSE None,
                                       !.facts.usedOldRead = @ \/ old],
                             k, intent, current))

\* ctl:578 adjustCount(this.#savesInFlight, key, -1);
\* ctl:579 if (this.#assignmentEdits.get(key) === edit) {
\* ctl:587 this.#flushQueued(month, categoryId, key);
\* #saveAssigned after its await.
ReceiveSave ==
    /\ Turn("call")
    /\  LET call == Head(ready).call
            c == CHOOSE x \in call.cats : TRUE
            k == <<call.month, c>>
            edit == edits[k]
            mine == edit /= None /\ edit.call = call.id /\ edit.status = "saving"
            s == Took
            settled == IF ~mine THEN s
                       ELSE IF call.status = "committed"
                            THEN RecordUndo([s EXCEPT !.edits[k] = None], call)
                            ELSE Refuse(s, k, call)
        IN /\ call.kind = "save"
           /\ Become(IF On("FlushDuringSave") \/ On("NoFlushAfterSave") THEN settled
                     ELSE FlushQueued(settled, k))

\* ctl:692 #clearPriorRefusals
\* ctl:694 this.#assignmentEdits.get(key) === prior
ClearPriorRefusals(s, call) ==
    LET edit(c) == s.edits[<<call.month, c>>]
        clears(c) == /\ edit(c) /= None
                     /\ IF On("ClearAnyRefusal") THEN edit(c).status = "refused"
                        ELSE call.prior[c] = edit(c)
        cleared == {c \in call.cats : clears(c)}
    IN [s EXCEPT !.edits = [k \in Keys |-> IF MonthOf(k) = call.month /\ CatOf(k) \in cleared
                                           THEN None ELSE @[k]],
                 !.facts.clearedNewer = @ \/ \E c \in cleared : call.prior[c] /= edit(c)]

\* ctl:724 .finally(
\* moveMoney records its undo right after it.
\* applyPlan and #stepHistory wait through one more promise.
ReceiveMutation ==
    /\ Turn("call")
    /\ LET call == Head(ready).call
           keys == {call.month} \X call.cats
           ok == call.status = "committed"
           changed == ok /\ \E c \in call.cats : call.receipt[c].before /= call.receipt[c].after
           cleared(s) == IF changed \/ (ok /\ call.kind = "move")
                         THEN ClearPriorRefusals(s, call) ELSE s
           flushed(s) == FlushEach(s, call.month, call.cats, InOrder)
           settled == IF On("FlushBeforeDecrement")
                      THEN AdjustPending(cleared(flushed(Took)), keys, -1)
                      ELSE flushed(cleared(AdjustPending(Took, keys, -1)))
       IN /\ call.kind /= "save"
          /\ Become(IF call.kind /= "move"
                    THEN [settled EXCEPT !.ready = Append(@, [what |-> "history", call |-> call])]
                    ELSE IF ok THEN RecordUndo(settled, call) ELSE settled)

\* ctl:913 this.#applyingPlanCount -= 1
\* ctl:1023 this.#applyingPlanCount -= 1
\* ctl:975 #handleHistoryFailure
\* applyPlan and #stepHistory after their awaits.
UpdateHistory ==
    /\ Turn("history")
    /\ LET call == Head(ready).call
           m == call.month
           ok == call.status = "committed"
           s == [Took EXCEPT !.applying = @ - 1]
           without(stack) == SelectSeq(stack, LAMBDA r : r.call /= call.record.call)
           with(stack) == IF ok THEN Append(stack, call.record) ELSE stack
       IN Become(CASE call.kind = "plan" -> IF ok THEN RecordUndo(s, call) ELSE s
                   [] call.status = "failed" -> s
                   [] call.kind = "undo" ->
                        [s EXCEPT !.undo[m] = without(@), !.redo[m] = with(@)]
                   [] call.kind = "redo" ->
                        [s EXCEPT !.redo[m] = without(@), !.undo[m] = with(@)])

(***************************************************************************)
(* Behaviour.                                                              *)
(***************************************************************************)
Loaded == [month |-> "October", rows |-> [c \in Cats |-> [shown |-> Start, confirmed |-> None]]]

Init ==
    /\ month = "October" /\ seen = Loaded /\ last = Loaded /\ asked = <<>>
    /\ remote = [m \in Months |-> IF m = "October" THEN Loaded.rows ELSE None]
    /\ local = remote
    /\ pending = [k \in Keys |-> 0]
    /\ queued = [k \in Keys |-> None]
    /\ edits = [k \in Keys |-> None]
    /\ epoch = [k \in Keys |-> 0]
    /\ timers = {} /\ reads = [k \in Keys |-> None]
    /\ undo = [m \in Months |-> <<>>] /\ redo = [m \in Months |-> <<>>]
    /\ applying = 0 /\ destroyed = FALSE /\ calls = <<>> /\ ready = <<>>
    /\ server = [k \in Keys |-> Start]
    /\ budgets = [calls |-> 0, edits |-> 0, moves |-> 0, plans |-> 0, history |-> 0,
                  switches |-> 0, refusals |-> 0, readFailures |-> 0, restores |-> 0,
                  retries |-> 0, outsideWrites |-> 0]
    /\ facts = [delivered |-> {}, dropped |-> {}, joined |-> {}, receipts |-> {},
                refusedSaves |-> {}, rebased |-> FALSE, sentTwice |-> FALSE,
                wrongBase |-> FALSE, usedOldRead |-> FALSE, clearedNewer |-> FALSE,
                strayed |-> FALSE, overwrote |-> FALSE, sentAfterDestroy |-> FALSE]

\* Nothing is in flight and no queued edit waits. Any other state without a next step is a
\* deadlock.
Done ==
    /\ Idle /\ calls = <<>> /\ asked = <<>> /\ timers = {}
    /\ destroyed \/ \A k \in Keys : queued[k] = None
    /\ UNCHANGED vars

TypeAssignment == \E c \in Cats, kind \in {"set", "delta"} : EnterAssignment(c, kind)
PressEscape == \E c \in Cats : RestoreAssignment(c)
PressRetry == \E c \in Cats : RetryRefusedAssignment(c)

Next ==
    \/ TypeAssignment \/ PressEscape \/ PressRetry
    \/ MoveMoney \/ ApplyPlan \/ Undo \/ Redo \/ ChangeMonth \/ DestroyController
    \/ CommitMutation \/ RefuseMutation \/ ReceiveTransition \/ FailOffMonthRead
    \/ FireReadRetry \/ OutsideWrite
    \/ Arrive \/ ReceiveOffMonthRead \/ ReceiveSave \/ ReceiveMutation
    \/ UpdateHistory
    \/ Done

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* Properties.                                                             *)
(***************************************************************************)
\* A queued edit is sent at most once.
SingleConsumption == ~facts.sentTwice

\* A queued edit resolves against the amount the server holds for its row.
ConfirmedBase == ~facts.wrongBase

\* A read that started before a newer change to the row never decides what to save.
EpochValidity == ~facts.usedOldRead

\* A relative edit typed on an amount that the server refused is never added to the older
\* amount. That save would also clear the refusal.
NoSilentRebase == ~facts.rebased

\* An operation never clears a refusal that appeared after it began.
RefusalOwnership == ~facts.clearedNewer

\* A queued edit is saved in the month it was typed in, and history stays with its month.
MonthCategoryIsolation ==
    /\ ~facts.strayed
    /\ \A m \in Months : \A stack \in {undo[m], redo[m]} :
           \A i \in 1..Len(stack) : stack[i].month = m

\* Undo and redo hold exactly the before and after amounts that the server returned.
ReceiptAccuracy ==
    \A m \in Months : \A stack \in {undo[m], redo[m]} : \A i \in 1..Len(stack) :
        \E r \in facts.receipts :
            /\ r.call = stack[i].call /\ r.month = m
            /\ \A c \in DOMAIN stack[i].entries : stack[i].entries[c] = r.entries[c]

\* A plan, undo or redo never overwrites an amount that differs from the one it expected.
GuardedUndo == ~facts.overwrote

\* After the page closes, no queued edit is sent.
SilentAfterDestroy == ~facts.sentAfterDestroy

\* Every edit the user typed was sent, is still queued, is part of an amount that was shown
\* as Not saved, or was dropped by the user.
NoLostEdit ==
    \A n \in 1..budgets.edits :
        \/ n \in facts.delivered \/ n \in facts.joined \/ n \in facts.dropped
        \/ \E k \in Keys : queued[k] /= None /\ n \in queued[k].from

\* While the page is open, a queued edit always has something on its way that will send it.
NoStrandedEdit ==
    \A k \in Keys :
        (queued[k] /= None /\ ~destroyed /\ Idle) =>
            \/ k \in timers \/ reads[k] /= None
            \/ \E i \in 1..Len(calls) : calls[i].month = MonthOf(k) /\ CatOf(k) \in calls[i].cats
=============================================================================
