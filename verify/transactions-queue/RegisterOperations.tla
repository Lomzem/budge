------------------------- MODULE RegisterOperations -------------------------
(***************************************************************************)
(* One RegisterController with its Triage sheet, the Composer above it,    *)
(* the Convex client under them, and the transaction functions on the      *)
(* server.                                                                 *)
(*                                                                         *)
(* A comment line such as `reg:882 async approve(` names the code below    *)
(* it. The text after the line number stands on that line. check.ts tests  *)
(* that.                                                                   *)
(*   ops  src/lib/features/transactions/domain/rowOperations.ts            *)
(*   que  src/lib/features/transactions/domain/triageQueue.ts              *)
(*   ord  src/lib/features/transactions/domain/heldOrder.ts                *)
(*   out  src/lib/features/transactions/domain/outgoingRows.ts             *)
(*   reg  src/lib/features/transactions/register.svelte.ts                 *)
(*   com  src/lib/features/transactions/composer.svelte.ts                 *)
(*   tri  src/lib/features/transactions/triage.svelte.ts                   *)
(*   sel  src/lib/features/transactions/selection.svelte.ts                *)
(*   und  src/lib/features/transactions/registerUndo.svelte.ts             *)
(*   hel  src/lib/features/transactions/heldOrder.svelte.ts                *)
(*   row  src/lib/features/transactions/registerRows.svelte.ts             *)
(*   pag  src/lib/features/transactions/paginatedQuery.svelte.ts           *)
(*   fil  src/lib/features/transactions/registerFilters.svelte.ts          *)
(*   fac  src/lib/features/transactions/rowFacts.ts                        *)
(*   srv  convex/transactions/functions.ts                                 *)
(*   led  convex/transactions/ledger.ts                                    *)
(* and in node_modules:                                                    *)
(*   cli  convex/src/browser/sync/client.ts                                *)
(*   req  convex/src/browser/sync/request_manager.ts                       *)
(*                                                                         *)
(* One action is one event: a tap, a server step, or a message from the    *)
(* server. The promise continuations that the event starts are microtasks. *)
(* They all run before the next event, so they belong to the same action.  *)
(* An operator that takes and returns a state s is a synchronous call.     *)
(***************************************************************************)
EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
    None,
    Variant,        \* {} is the code as written. See Breaks.
    Repairs,        \* {} is the code as written. See Fixes.
    RowCount,       \* how many bank rows the register starts with
    Categorized,    \* the bank rows that start with Category A
    Approved,       \* the bank rows that start approved
    Home, Away,     \* the filter the page opens with, and the other one
    Options,        \* what the user picks: A, B, none, T0 or T1
    MaxApproves, MaxPicks, MaxEdits, MaxBulks, MaxUndos, MaxTicks, MaxSelects,
    MaxViews, MaxGroups, MaxCreates, MaxReviews, MaxOpens, MaxCards,
    MaxRefusals, MaxLate,
    MayDestroy

Breaks == {
    "SettleClobbers", "KeepRefused", "UndoBeforeConfirm", "NoRetire",
    "EndAnyVisit", "ClearAnySelection", "NoHold", "DropRefusedDraft",
    "NoReconcile", "KeepKnown", "NoDestroyCheck", "SwallowLateRefusal",
    "RefusalJumps", "LeaveAnyVisit", "LateHandOff", "BulkLeavesHeld",
    "ForgetOwnCreates", "AnchorAcrossSections", "PickOverTransfer", "SettleMidAnswer" }
\* One change to the code for each bug that check.ts lists under FINDINGS.
Fixes == {}
ASSUME Variant \subseteq Breaks /\ Repairs \subseteq Fixes

On(change) == change \in Variant
Fixed(change) == change \in Repairs

Bank == {id \in {"r1", "r2", "r3"} :
           \/ id = "r1" \/ (id = "r2" /\ RowCount > 1) \/ (id = "r3" /\ RowCount > 2)}
Created == {"n1", "n2"}
Ids == Bank \cup Created
\* The server lists the newest date first.
Newest == SelectSeq(<<"n2", "n1", "r1", "r2", "r3">>, LAMBDA id : id \in Ids)
\* r1 and r3 share a payee.
PayeeOf(id) == IF id = "r2" THEN "Q" ELSE "P"

VARIABLES
    view,       \* filters.key, how often it changed, byPayee, and whether it is too new
    list,       \* #rows.all by id, or None while it loads
    more,       \* triage #more.results by id, or None while it is skipped or loads
    asked,      \* query subscriptions the server has not answered, oldest first
    server,     \* the transactions table
    ops,        \* #ops.entries
    held,       \* #held
    undo,       \* RegisterUndo: #entry, #revision, #claimed, #retiredAt
    sel,        \* SelectionPerScope, #selectMode, #selectVisit, #bulk, #bulkSelectVisit
    problem,    \* #problem
    tri,        \* Triage
    outgoing,   \* Composer #outgoing
    created,    \* Composer #created
    kept,       \* Composer #refused
    editor,     \* the open TransactionEditor, or None
    destroyed,  \* #destroyed
    calls,      \* mutations whose promise is still open, in request order
    budgets,    \* how many of each bounded event have happened
    facts,      \* what happened, for the properties. No step of the code as written reads it.
    page,       \* what the user sees, computed from the other variables
    did         \* the last action, for the replay. No action reads it.

State == [view |-> view, list |-> list, more |-> more, asked |-> asked,
          server |-> server, ops |-> ops, held |-> held, undo |-> undo, sel |-> sel,
          problem |-> problem, tri |-> tri, outgoing |-> outgoing, created |-> created, kept |-> kept,
          editor |-> editor, destroyed |-> destroyed, calls |-> calls,
          budgets |-> budgets, facts |-> facts]

vars == <<view, list, more, asked, server, ops, held, undo, sel, problem, tri,
          outgoing, created, kept, editor, destroyed, calls, budgets, facts, page, did>>

\* The configs name it as the VIEW, so that `did` and `page` split no states.
Distinct == <<view, list, more, asked, server, ops, held, undo, sel, problem, tri,
              outgoing, created, kept, editor, destroyed, calls, budgets, facts>>

Spend(s, event) == [s EXCEPT !.budgets[event] = @ + 1]

(***************************************************************************)
(* Sequences.                                                              *)
(***************************************************************************)
SetOf(list_) == {list_[i] : i \in 1..Len(list_)}
IndexIn(list_, x) == CHOOSE i \in 1..Len(list_) : list_[i] = x
Without(list_, x) == SelectSeq(list_, LAMBDA y : y /= x)
InsertAfter(list_, at, x) == SubSeq(list_, 1, at) \o <<x>> \o SubSeq(list_, at + 1, Len(list_))
Before(list_, x, y) == IndexIn(list_, x) < IndexIn(list_, y)

(***************************************************************************)
(* TLC evaluates a function on first use. In random runs that is after the *)
(* state it reads has changed, so each function in the state is TLCEval'd. *)
(***************************************************************************)

(***************************************************************************)
(* rowOperations.ts.                                                       *)
(***************************************************************************)
\* ops:77 function fieldsOf(
FieldsOf(op) ==
    CASE op.kind = "approve" -> {"approved"}
      [] op.kind = "categorize" -> {"category"}
      [] op.kind = "edit" -> {"details", "category", "approved"}

\* ops:64 function isBulk(
IsBulk(op) == op.target /= "rows"

\* ops:68 function names<
Names(op, id) == op.target /= "scope" /\ id \in op.ids

\* ops:72 function covers(
Covers(op, id, approved) == IF op.target = "scope" THEN ~approved ELSE id \in op.ids

\* ops:94 function overlaps<
Overlaps(one, other) ==
    /\ one.target /= "scope" /\ other.target /= "scope"
    /\ one.ids \cap other.ids /= {}
    /\ FieldsOf(one) \cap FieldsOf(other) /= {}

\* ops:107 function awaitsLookup(
AwaitsLookup(op) == ~op.confirmed /\ op.kind = "categorize" /\ op.phase = "lookup"

\* ops:111 function withoutOutlived<
\* A confirmed operation stays while an older one on the same field is still pending.
WithoutOutlived(entries) ==
    SelectSeq(entries, LAMBDA entry :
        \/ ~entry.confirmed
        \/ \E i \in 1..Len(entries) :
              ~entries[i].confirmed /\ entries[i].id < entry.id /\ Overlaps(entries[i], entry))

\* ops:119 export function begin<
\* ops:125 const kept = s.entries.filter((entry) => !(awaitsLookup(entry) && overlaps(entry, started)));
BeginOp(entries, op) ==
    Append(WithoutOutlived(SelectSeq(entries, LAMBDA entry : ~(AwaitsLookup(entry) /\ Overlaps(entry, op)))),
           op)

\* ops:129 export function updatePhase<
UpdatePhase(entries, id, phase) ==
    TLCEval([i \in 1..Len(entries) |->
        IF entries[i].id = id THEN [entries[i] EXCEPT !.phase = phase] ELSE entries[i]])

\* ops:144 export function settle<
SettleOp(entries, id, outcome) ==
    LET mine == {i \in 1..Len(entries) : entries[i].id = id}
        clobbered(entry) == \E i \in mine : entry.id /= id /\ Overlaps(entries[i], entry)
        left == IF outcome = "confirmed"
                THEN TLCEval([i \in 1..Len(entries) |->
                        IF i \in mine THEN [entries[i] EXCEPT !.confirmed = TRUE] ELSE entries[i]])
                ELSE IF outcome = "refused" /\ On("KeepRefused") THEN entries
                ELSE SelectSeq(entries, LAMBDA entry : entry.id /= id)
    IN WithoutOutlived(IF On("SettleClobbers")
                       THEN SelectSeq(left, LAMBDA entry : ~clobbered(entry)) ELSE left)

\* ops:156 export function applied<
\* ops:165 if (change.phase !== 'category') return row;
\* fac:12 if (row.transfer) return
\* fac:13 if (row.splits) return 'Split';
\* A change to the Category leaves a Transfer or a split on the row, and the row shows those first.
Applied(shown, op) ==
    LET cat == IF shown.cat \in {"T", "S"} THEN shown.cat ELSE op.cat
    IN CASE op.kind = "approve" -> [shown EXCEPT !.approved = TRUE]
         [] op.kind = "edit" -> [cat |-> cat, approved |-> TRUE]
         [] op.kind = "categorize" ->
              IF op.phase /= "category" THEN shown
              ELSE [cat |-> cat, approved |-> shown.approved \/ op.approves]

RECURSIVE ProjectFrom(_, _, _, _)
ProjectFrom(entries, id, shown, i) ==
    IF i > Len(entries) THEN shown
    ELSE ProjectFrom(entries, id,
                     IF Names(entries[i], id) /\ (entries[i].confirmed \/ ~IsBulk(entries[i]))
                     THEN Applied(shown, entries[i]) ELSE shown,
                     i + 1)
\* ops:177 export function project<
\* ops:179 .filter(({ target, confirmed }) => names(target, row.id) && (confirmed || !isBulk(target)))
Project(entries, id, saved) == ProjectFrom(entries, id, saved, 1)

\* ops:183 export function latest<
Latest(entries, id, field) ==
    LET found == {i \in 1..Len(entries) :
                    Names(entries[i], id) /\ ~IsBulk(entries[i]) /\ field \in FieldsOf(entries[i])}
    IN IF found = {} THEN None ELSE entries[CHOOSE i \in found : \A j \in found : j <= i]

\* ops:193 export function locks<
Locks(entries, id, approved) ==
    \E i \in 1..Len(entries) :
        /\ ~entries[i].confirmed /\ Covers(entries[i], id, approved)
        /\ IsBulk(entries[i]) \/ (entries[i].kind = "categorize" /\ entries[i].phase /= "category")

\* ops:202 export function hasPending<
HasPending(entries, id) ==
    \E i \in 1..Len(entries) :
        ~entries[i].confirmed /\ (entries[i].target = "scope" \/ id \in entries[i].ids)

\* ops:208 export function pendingRows<
PendingRows(entries) ==
    UNION {entries[i].ids : i \in {j \in 1..Len(entries) :
                                     ~entries[j].confirmed /\ ~IsBulk(entries[j])}}

\* ops:216 export function bulkPending(
BulkPending(entries, kind) ==
    \E i \in 1..Len(entries) :
        ~entries[i].confirmed /\ IsBulk(entries[i]) /\ entries[i].kind = kind

\* ops:251 function mayBe<
\* Every create in the model has the same fingerprint, so a row matches when it is new.
MayBe(entry, id) == id \in Created /\ id \notin entry.known

RECURSIVE Pairs(_, _)
\* How many of the entries get a row of their own.
Pairs(entries, rows) ==
    IF entries = <<>> THEN 0
    ELSE LET skipped == Pairs(Tail(entries), rows)
             paired == {1 + Pairs(Tail(entries), rows \ {id}) :
                          id \in {row \in rows : MayBe(Head(entries), row)}}
         IN CHOOSE most \in paired \cup {skipped} : \A n \in paired \cup {skipped} : n <= most

\* ops:263 export function reconcileOutgoing<
\* The claim search leaves the entries that no row can stand for.
Unclaimed(entries, rows) ==
    IF On("NoReconcile") THEN Len(entries) ELSE Len(entries) - Pairs(entries, rows)

\* ops:283 export function resolveOutgoing<
\* ops:292 knownServerIds: new Set([...entry.knownServerIds, serverId])
ResolveOutgoing(entries, draft, id) ==
    LET others == SelectSeq(entries, LAMBDA entry : entry.draft /= draft)
    IN IF On("KeepKnown") THEN others
       ELSE TLCEval([i \in 1..Len(others) |-> [others[i] EXCEPT !.known = @ \cup {id}]])

(***************************************************************************)
(* The rows on the page.                                                   *)
(***************************************************************************)
\* fil:110 readonly filtering
Filtering(name) == name /= "all"

\* srv:110 export const list
Admits(name, saved) ==
    IF saved = None THEN FALSE ELSE name = "waiting" => ~saved.approved
Answer(name, table) == TLCEval([id \in Ids |-> IF Admits(name, table[id]) THEN table[id] ELSE None])
\* tri:120 return { ...scope, ...args, uncategorized: true as const };
MoreAnswer(name, table) ==
    TLCEval([id \in Ids |-> IF ~Admits(name, table[id]) THEN None
                    ELSE IF table[id].cat = "none" THEN table[id] ELSE None])

Live(s, id) == IF s.list = None THEN FALSE ELSE s.list[id] /= None
LiveIds(s) == {id \in Ids : Live(s, id)}

\* reg:109 const sectionOf
ApprovedIn(table, id) == table[id].approved
SectionOf(saved) == IF saved.approved THEN "Approved" ELSE "Unapproved"
Labels == {"", "Unapproved", "Approved"}

RECURSIVE BeforeHeld(_, _, _)
BeforeHeld(order, at, placed) ==
    IF at = 0 THEN 0
    ELSE IF order[at] \in SetOf(placed) THEN at ELSE BeforeHeld(order, at - 1, placed)
RECURSIVE AfterHeld(_, _, _)
AfterHeld(order, at, placed) ==
    IF at > Len(order) THEN 0
    ELSE IF order[at] \in SetOf(placed) THEN at ELSE AfterHeld(order, at + 1, placed)
\* ord:45 function placeFor(
PlaceFor(order, at, placed) ==
    LET before == BeforeHeld(order, at - 1, placed)
        after == AfterHeld(order, at + 1, placed)
    IN IF before /= 0 THEN IndexIn(placed, order[before])
       ELSE IF after = 0 THEN 0 ELSE IndexIn(placed, order[after]) - 1

\* ord:62 const order = held.orders.get(label) ?? [];
\* The rows that a held row takes its place from.
Neighbours(s, label) ==
    IF On("AnchorAcrossSections")
    THEN s.held.orders[""] \o s.held.orders["Unapproved"] \o s.held.orders["Approved"]
    ELSE s.held.orders[label]
RECURSIVE PlaceHeld(_, _, _, _)
PlaceHeld(s, label, i, placed) ==
    IF i > Len(s.held.orders[label]) THEN placed
    ELSE LET id == s.held.orders[label][i]
             entry == s.held.rows[id]
             shows == Live(s, id) \/ (Filtering(s.view.name) /\ entry.snapshot /= None)
             order == Neighbours(s, label)
         IN PlaceHeld(s, label, i + 1,
                      IF entry = None THEN placed
                      ELSE IF ~shows THEN placed
                      ELSE InsertAfter(placed, PlaceFor(order, IndexIn(order, id), placed), id))

\* ord:53 export function arrange<
\* reg:178 readonly #arranged
Section(s, label) ==
    PlaceHeld(s, label, 1, SelectSeq(Newest, LAMBDA id :
        /\ Live(s, id) /\ s.held.rows[id] = None
        /\ label = "" \/ SectionOf(s.list[id]) = label))

\* reg:222 readonly #listed
Listed(s) ==
    IF s.list = None THEN <<>>
    ELSE IF Filtering(s.view.name) THEN Section(s, "")
    ELSE Section(s, "Unapproved") \o Section(s, "Approved")
OrdersToHold(s) ==
    TLCEval([label \in Labels |->
        IF Filtering(s.view.name) = (label = "") THEN Section(s, label) ELSE <<>>])

SavedRow(s, id) == IF Live(s, id) THEN s.list[id] ELSE s.held.rows[id].snapshot
\* reg:525 #projected(row: Row): Row {
Shown(s, id) == Project(s.ops, id, SavedRow(s, id))

\* reg:574 isBusy(row: Row) {
IsBusy(s, id, shown) == Locks(s.ops, id, shown.approved)

\* reg:562 clearHeldOrder() {
NothingHeld == [orders |-> TLCEval([label \in Labels |-> <<>>]), rows |-> TLCEval([id \in Ids |-> None])]

\* reg:557 #hold(row: Row) {
\* hel:34 hold(row: Row, shown: readonly Section<Row>[]): boolean {
\* ord:19 export function hold<
Holds(s, id) == ~On("NoHold") /\ ~s.view.grouped /\ id \in SetOf(Listed(s))
Hold(s, id) ==
    IF ~Holds(s, id) THEN s
    ELSE [s EXCEPT !.held = [orders |-> OrdersToHold(s),
                             rows |-> [s.held.rows EXCEPT ![id] = [snapshot |-> SavedRow(s, id)]]]]
StartsHold(s, id) == Holds(s, id) /\ s.held.rows[id] = None

\* ord:40 export function release<
Release(s, id) == [s EXCEPT !.held.rows[id] = None]

(***************************************************************************)
(* RegisterUndo and SelectionPerScope.                                     *)
(***************************************************************************)
\* sel:63 mark(): SelectionMark {
Mark(s) == [generation |-> s.sel.generation, scope |-> s.view.name, visit |-> s.view.visit]

\* sel:68 owns(mark: SelectionMark): boolean {
Owns(s, from) == from.generation = s.sel.generation /\ from.visit = s.view.visit

\* und:56 const inView = () =>
InView(s, from) == (~s.destroyed \/ On("NoDestroyCheck")) /\ from.scope = s.view.name

\* und:58 const ownsSelection
OwnsSelection(s, from) == InView(s, from) /\ Owns(s, from)

\* und:51 begin(trackSelection = false) {
\* reg:503 #begin(trackSelection = false) {
Begin(s) ==
    LET undone == IF s.undo.entry = None THEN FALSE ELSE s.undo.entry.kind = "undone"
    IN [s EXCEPT !.problem = None,
                 !.undo.revision = @ + 1,
                 !.undo.entry = IF undone THEN None ELSE @]

\* und:101 retiring() {
Retiring(s) == [s EXCEPT !.undo.revision = @ + 1]

\* und:108 #isRetired(
IsRetired(s, ids, since) == \E id \in ids : s.undo.retiredAt[id] > since

\* und:112 #retireAt(
RetireAt(s, ids, at) ==
    LET entry == s.undo.entry
        gone == IF entry = None THEN FALSE ELSE s.undo.claimed < at /\ entry.ids \cap ids /= {}
    IN IF On("NoRetire") THEN s
       ELSE [s EXCEPT
               !.undo.retiredAt = TLCEval([id \in Ids |-> IF id \in ids /\ @[id] < at THEN at ELSE @[id]]),
               !.undo.entry = IF gone THEN None ELSE @]

\* und:63 claimUndo: (outcome: Outcome) => {
MayClaim(s, call, ids) ==
    /\ IF call.tracks THEN OwnsSelection(s, call.from) ELSE InView(s, call.from)
    /\ call.revision > s.undo.claimed
    /\ ~IsRetired(s, ids, call.revision)
Claim(s, call, entry) ==
    IF ~MayClaim(s, call, entry.ids) THEN s
    ELSE [s EXCEPT !.undo.claimed = call.revision, !.undo.entry = entry,
                   !.facts.spoke = @ \/ s.destroyed]

Entry(call, kind, ids) ==
    [kind |-> kind, ids |-> ids, scope |-> call.from.scope, call |-> call.id, acted |-> call.acted,
     cat |-> call.cat, changes |-> call.changes]

\* und:34 readonly shown
ShownUndo(s) ==
    IF s.undo.entry = None THEN None
    ELSE IF s.undo.entry.scope = s.view.name THEN s.undo.entry ELSE None

\* reg:304 readonly undoBlocked
UndoBlocked(s) ==
    LET entry == ShownUndo(s)
    IN IF entry = None THEN FALSE ELSE entry.ids \cap PendingRows(s.ops) /= {}

\* sel:28 settle(shown: readonly TransactionId[]): boolean {
SettleSelection(s) ==
    LET left == s.sel.ids \ LiveIds(s)
    IN IF s.sel.settledIn = s.view.visit THEN s
       ELSE [s EXCEPT !.sel.settledIn = s.view.visit,
                      !.sel.ids = @ \ left,
                      !.sel.generation = IF left = {} THEN @ ELSE @ + 1]

\* sel:57 clear() {
ClearSelection(s) ==
    [s EXCEPT !.sel.generation = @ + 1, !.sel.settledIn = s.view.visit, !.sel.ids = {}]

\* sel:72 of<
\* reg:229 readonly selected: Row[]
Selected(s) == s.sel.ids \cap LiveIds(s)

SetProblem(s, kind, id) ==
    [s EXCEPT !.problem = [kind |-> kind, row |-> id],
              !.facts.spoke = @ \/ s.destroyed,
              !.facts.owed = {}]

(***************************************************************************)
(* triageQueue.ts and the Triage sheet.                                    *)
(***************************************************************************)
\* tri:64 readonly #rows
\* tri:65 this.#active ? dedupeById([...this.#host.loaded(), ...this.#more.results]) : []
Extra(s, id) == IF s.more = None THEN FALSE ELSE s.more[id] /= None
Loaded(s, id) == Live(s, id) \/ Extra(s, id)
LoadedRow(s, id) == IF Live(s, id) THEN s.list[id] ELSE s.more[id]
CardOrder(s) ==
    LET live(approved) == SelectSeq(Newest, LAMBDA id :
            IF Live(s, id) THEN s.list[id].approved = approved ELSE FALSE)
        extra == SelectSeq(Newest, LAMBDA id : ~Live(s, id) /\ Extra(s, id))
    IN IF s.list = None THEN extra
       ELSE IF Filtering(s.view.name)
       THEN SelectSeq(Newest, LAMBDA id : Live(s, id)) \o extra
       ELSE live(FALSE) \o live(TRUE) \o extra

\* tri:67 readonly #open
\* reg:412 movesAccounts: (row) => this.#pick(row)?.phase === 'transfer',
MovesAccounts(s, id) ==
    LET pick == Latest(s.ops, id, "category")
    IN IF pick = None THEN FALSE ELSE pick.kind = "categorize" /\ pick.phase = "transfer"
Open(s) ==
    IF ~s.tri.active THEN <<>>
    ELSE SelectSeq(CardOrder(s), LAMBDA id :
           Project(s.ops, id, LoadedRow(s, id)).cat = "none" /\ ~MovesAccounts(s, id))

\* tri:171 find(id: TransactionId): Row | undefined {
Found(s, id) == Loaded(s, id) \/ s.tri.seen[id] /= None
Find(s, id) == Project(s.ops, id, IF Loaded(s, id) THEN LoadedRow(s, id) ELSE s.tri.seen[id])

CardOf(queue) == IF queue.current = None THEN "" ELSE queue.current.id

\* que:21 function showNext<
\* que:30 others.find((card) => queue.refused.has(card.id)) ??
ShowNext(queue, open, payee) ==
    LET others == Without(open, CardOf(queue))
        fresh == SelectSeq(others, LAMBDA id : id \notin queue.skipped)
        refused == SelectSeq(others, LAMBDA id : id \in SetOf(queue.refused))
        same == SelectSeq(fresh, LAMBDA id : PayeeOf(id) = payee)
        next == IF refused /= <<>> THEN Head(refused)
                ELSE IF same /= <<>> THEN Head(same)
                ELSE IF fresh /= <<>> THEN Head(fresh) ELSE ""
    IN [queue EXCEPT !.current = IF next = "" THEN None ELSE [id |-> next, again |-> FALSE],
                     !.trail = IF next = "" THEN @ ELSE Without(@, next)]

\* que:40 function leaving<
Leaving(queue) ==
    IF queue.current = None THEN queue
    ELSE LET id == queue.current.id
         IN [queue EXCEPT !.skipped = @ \ {id}, !.refused = Without(@, id),
                          !.trail = Append(Without(@, id), id)]

\* que:71 export function advance<
Advance(queue, open, payee) == ShowNext(Leaving(queue), open, payee)

\* que:79 export function skip<
Skip(queue, open) ==
    IF queue.current = None THEN queue
    ELSE LET id == queue.current.id
             left == Leaving(queue)
         IN ShowNext([left EXCEPT !.skipped = IF id \in SetOf(open) THEN @ \cup {id} ELSE @],
                     open, "")

\* que:61 export function settle<
\* que:66 if (current?.revisiting === true || open.some((card) => card.id === current?.id)) return queue;
SettleQueue(queue, open) ==
    IF queue.current = None THEN ShowNext(queue, open, "")
    ELSE IF queue.current.again \/ queue.current.id \in SetOf(open) THEN queue
    ELSE ShowNext(queue, open, "")

\* que:91 export function refuse<
RefuseCard(queue, id) ==
    [queue EXCEPT !.skipped = @ \ {id},
                  !.refused = IF id \in SetOf(@) THEN @ ELSE Append(@, id),
                  !.current = IF On("RefusalJumps") THEN [id |-> id, again |-> FALSE] ELSE @]

\* que:103 export function back<
BackCard(queue) ==
    LET previous == queue.trail[Len(queue.trail)]
    IN [queue EXCEPT !.current = [id |-> previous, again |-> TRUE],
                     !.trail = SubSeq(@, 1, Len(@) - 1)]

NoCards == [current |-> None, skipped |-> {}, refused |-> <<>>, trail |-> <<>>]

\* reg:430 if (!this.#destroyed) this.#problem = problem;
Report(s, id) ==
    IF s.destroyed /\ ~On("NoDestroyCheck") THEN s ELSE SetProblem(s, "late", id)

\* tri:147 close() {
\* tri:149 const [unsaved] = this.#queue.refused;
CloseSheet(s) ==
    LET refused == s.tri.queue.refused
        closed == [s EXCEPT !.tri.active = FALSE, !.tri.fresh = s.more /= None, !.more = None,
                            !.asked = SelectSeq(@, LAMBDA ask : ask.what /= "more")]
    IN IF ~s.tri.active THEN s
       ELSE IF refused = <<>> THEN closed ELSE Report(closed, Head(refused))

\* tri:220 #show(next: Queue) {
\* tri:229 #turnTo(id: TransactionId) {
\* tri:226 if (next.current === undefined && this.#more.status === 'Exhausted') this.close();
\* `byHand` says that the user asked for the next card.
Show(s, queue, byHand) ==
    LET before == CardOf(s.tri.queue)
        next == CardOf(queue)
        turned == next /= "" /\ next /= before
        strays == ~byHand /\ before /= "" /\ next /= before /\ before \in SetOf(Open(s))
        shown == [s EXCEPT !.tri.queue = queue,
                           !.tri.seen = IF ~turned THEN @
                                        ELSE IF Loaded(s, next)
                                        THEN [@ EXCEPT ![next] = LoadedRow(s, next)] ELSE @,
                           !.facts.strayedCard = @ \/ strays]
    IN IF next = "" /\ s.more /= None THEN CloseSheet(shown) ELSE shown

\* tri:157 settle() {
SettleSheet(s) ==
    IF ~s.tri.active THEN s ELSE Show(s, SettleQueue(s.tri.queue, Open(s)), FALSE)

\* com:179 #open(opened: Opened, open: (editor: TransactionEditor) => void) {
\* com:180 if (this.#editor?.isOpen) return;
OpenEditor(s, opened) ==
    IF s.editor /= None THEN s ELSE [s EXCEPT !.editor = opened]
EditorOn(kind, id, draft) == [kind |-> kind, row |-> id, draft |-> draft, saving |-> FALSE]

\* reg:641 edit(row: Row, option?: string) {
\* reg:642 if (this.#destroyed || this.isBusy(row)) return;
\* tri:245 #handOff(row: Row, option: string) {
HandOff(s, id, shown) ==
    IF (s.destroyed /\ ~On("LateHandOff")) \/ IsBusy(s, id, shown) THEN s
    ELSE [OpenEditor(s, EditorOn("handOff", id, 0)) EXCEPT !.facts.spoke = @ \/ s.destroyed]

\* tri:265 #leave(row: Row, option: string) {
\* tri:275 if (this.#active) this.#show(advance(this.#queue, this.#open, row.payeeId));
Leave(s, id, cat, byHand) ==
    LET ready == [s EXCEPT !.tri.lookingUp = FALSE]
    IN IF ~s.tri.active THEN ready
       ELSE IF cat = "none" THEN Show(ready, Skip(ready.tri.queue, Open(ready)), byHand)
       ELSE Show(ready, Advance(ready.tri.queue, Open(ready), PayeeOf(id)), byHand)

\* tri:294 #refused(row: Row, option: string, reason: string, sameVisit: boolean) {
\* tri:296 this.#host.onproblem(`${payeeOf(row)}: ${reason}`);
RefusePick(s, id, visit) ==
    LET owes == [s EXCEPT !.facts.owed = IF s.destroyed THEN @ ELSE @ \cup {id}]
    IN IF visit /= s.tri.visit \/ ~s.tri.active
       THEN IF On("SwallowLateRefusal") THEN owes ELSE Report(owes, id)
       ELSE LET refused == RefuseCard(s.tri.queue, id)
            IN SettleSheet(IF On("RefusalJumps") THEN Show(owes, refused, FALSE)
                           ELSE [owes EXCEPT !.tri.queue = refused])

(***************************************************************************)
(* Requests.                                                               *)
(***************************************************************************)
Call(s, kind, ids) ==
    [id |-> s.budgets.calls + 1, kind |-> kind, ids |-> ids, row |-> "", cat |-> "none",
     approves |-> FALSE, op |-> 0, src |-> "register", revision |-> 0, retires |-> 0,
     from |-> Mark(s), tracks |-> FALSE, startedHold |-> FALSE, selectVisit |-> 0,
     selections |-> s.facts.selections, visit |-> s.tri.visit, draft |-> 0, shown |-> None,
     acted |-> s.undo.revision, changes |-> <<>>, undone |-> None, origin |-> 0, status |-> "sent", arrived |-> FALSE]

\* cli:917 enqueueMutation
Send(s, call) ==
    [Spend(s, "calls") EXCEPT
        !.calls = Append(@, call),
        !.facts.last = TLCEval([id \in Ids |-> IF id \in call.ids THEN call.id ELSE @[id]])]

StartOp(s, target, ids, kind, cat, approves, phase) ==
    [Spend(s, "ops") EXCEPT
        !.ops = BeginOp(@, [id |-> s.budgets.ops + 1, target |-> target, ids |-> ids, kind |-> kind,
                            cat |-> cat, approves |-> approves, phase |-> phase,
                            confirmed |-> FALSE])]
LastOp(s) == s.budgets.ops

\* The user expects a row that they changed alone to stay where it is. Rows that a bulk
\* action, an edit or Undo changes may move.
Touch(s, id) ==
    IF s.view.grouped \/ s.facts.fingers[id] /= None THEN s
    ELSE [s EXCEPT !.facts.fingers[id] = Listed(s)]
LetGo(s, id) == [s EXCEPT !.facts.fingers[id] = None]
Stir(s, ids) ==
    [s EXCEPT !.facts.stirred = @ \cup ids,
              !.facts.fingers = TLCEval([id \in Ids |-> IF id \in ids THEN None ELSE @[id]])]
\* A new view, a new grouping and the sheet drop the held order. A row that is still being
\* saved then moves when its answer arrives.
NoFingers(s) ==
    LET looked == {i \in 1..Len(s.asked) : s.asked[i].what = "lookup"}
    IN [s EXCEPT !.facts.fingers = TLCEval([id \in Ids |-> None]),
                 !.facts.stirred = UNION ({s.calls[i].ids : i \in 1..Len(s.calls)}
                                          \cup {s.asked[i].calls[1].ids : i \in looked})]

(***************************************************************************)
(* What the user sees.                                                     *)
(***************************************************************************)
\* out:24 export function admitsCreated(
\* reg:200 readonly #outgoing
\* out:45 export function placeOutgoing<
OutgoingShown(s) ==
    IF s.list = None \/ s.view.grouped \/ s.view.name = "waiting" THEN 0
    ELSE Unclaimed(s.outgoing, LiveIds(s))

Sheet(s) ==
    LET queue == s.tri.queue
        card == CardOf(queue)
        known == IF card = "" THEN FALSE ELSE Found(s, card)
        alert == IF queue.refused = <<>> THEN ""
                 ELSE IF card \in SetOf(queue.refused) THEN card
                 ELSE queue.refused[Len(queue.refused)]
    IN [card |-> IF known THEN card ELSE "",
        cat |-> IF known THEN Find(s, card).cat ELSE "",
        left |-> Cardinality(SetOf(Open(s)) \ queue.skipped),
        lookingUp |-> s.tri.lookingUp,
        back |-> queue.trail /= <<>> /\ ~s.tri.lookingUp, alert |-> alert]

Page(s) ==
    LET ids == IF s.destroyed THEN <<>> ELSE Listed(s)
        entry == ShownUndo(s)
    IN [loaded |-> s.list /= None,
        rows |-> TLCEval([i \in 1..Len(ids) |->
                    [id |-> ids[i], cat |-> Shown(s, ids[i]).cat, approved |-> Shown(s, ids[i]).approved,
                     busy |-> IsBusy(s, ids[i], Shown(s, ids[i]))]]),
        outgoing |-> IF s.destroyed THEN 0 ELSE OutgoingShown(s),
        undo |-> IF entry = None THEN None ELSE [kind |-> entry.kind, ids |-> entry.ids],
        undoBlocked |-> UndoBlocked(s),
        problem |-> s.problem,
        selected |-> Selected(s), selecting |-> s.sel.mode,
        sheet |-> IF s.tri.active /\ s.editor = None /\ ~s.destroyed THEN Sheet(s) ELSE None,
        editor |-> IF s.editor = None THEN "" ELSE s.editor.kind,
        kept |-> Len(s.kept)]

(***************************************************************************)
(* What the user does.                                                     *)
(***************************************************************************)
\* The sheet and the editor are modal.
CanAct == ~destroyed /\ ~tri.active /\ editor = None
CanTap(id) == CanAct /\ ~sel.mode /\ id \in Bank /\ id \in SetOf(Listed(State))

Become(next, step) ==
    \E s \in {next} :
        /\ view' = s.view /\ list' = s.list /\ more' = s.more /\ asked' = s.asked
        /\ server' = s.server /\ ops' = s.ops /\ held' = s.held /\ undo' = s.undo
        /\ sel' = s.sel /\ problem' = s.problem /\ tri' = s.tri /\ outgoing' = s.outgoing
        /\ created' = s.created /\ kept' = s.kept /\ editor' = s.editor /\ destroyed' = s.destroyed
        /\ calls' = s.calls /\ budgets' = s.budgets /\ facts' = s.facts
        /\ page' = Page(s) /\ did' = step

Step(what) == [do |-> what, row |-> "", option |-> "", count |-> 0]
StepOn(what, id) == [Step(what) EXCEPT !.row = id]
StepWith(what, id, option) == [StepOn(what, id) EXCEPT !.option = option]

\* reg:884 async approve(row: Row) {
\* reg:885 if (row.approved || this.isBusy(row) || this.hasLeft(row)) return;
\* reg:905 !operation.claimUndo({
ApproveRow(id) ==
    LET s == Spend(Touch(Begin(State), id), "approves")
        started == StartOp(Hold(s, id), "rows", {id}, "approve", "none", TRUE, "category")
        call == [Call(s, "approve", {id}) EXCEPT
                    !.row = id, !.op = LastOp(started), !.revision = s.undo.revision,
                    !.startedHold = StartsHold(s, id)]
        sent == Send(started, call)
    IN /\ budgets.approves < MaxApproves /\ CanTap(id) /\ Live(State, id)
       /\ ~Shown(State, id).approved /\ ~IsBusy(State, id, Shown(State, id))
       /\ Become(IF On("UndoBeforeConfirm") THEN Claim(sent, call, Entry(call, "approved", {id}))
                 ELSE sent, StepOn("approve", id))

IsTransfer(option) == option \in {"T0", "T1"}
Movable(shown) == shown.cat \in {"none", "A", "B"}

\* The Convex client asks a query once while an equal one is open, and answers both.
AskLookup(asks, call) ==
    LET same == {i \in 1..Len(asks) :
                   IF asks[i].what /= "lookup" THEN FALSE
                   ELSE asks[i].calls[1].row = call.row /\ asks[i].calls[1].cat = call.cat}
    IN IF same = {} THEN Append(asks, [what |-> "lookup", calls |-> <<call>>])
       ELSE [asks EXCEPT ![CHOOSE i \in same : TRUE].calls = Append(@, call)]
\* reg:819 async saveCategory(
\* reg:824 const retire = this.#undo.retiring();
\* reg:825 const id = this.#start(row, change);
\* reg:839 const startedHold = hold && this.#hold(row);
\* The part up to its first await.
SaveCategory(s, call, id, shown, option) ==
    LET retiring == Retiring(s)
        saved == IF Live(s, id) THEN s.list[id] ELSE shown
        approves == ~saved.approved /\ option /= "none"
        looksUp == IsTransfer(option)
        stirs == IF call.src = "triage" THEN {id} ELSE {}
        started == StartOp(Stir(retiring, stirs), "rows", {id}, "categorize", option, approves,
                           IF looksUp THEN "lookup" ELSE "category")
        holds == call.src = "register" /\ ~looksUp
        picked == [call EXCEPT !.row = id, !.cat = option, !.approves = approves, !.shown = shown,
                               !.op = LastOp(started), !.retires = retiring.undo.revision,
                               !.acted = retiring.undo.revision,
                               !.startedHold = holds /\ StartsHold(started, id)]
    IN IF looksUp THEN [started EXCEPT !.asked = AskLookup(@, picked)]
       ELSE Send(IF holds THEN Hold(started, id) ELSE started, picked)

\* reg:747 pickCategory(row: Row, option: string, remember: boolean) {
\* reg:721 #isSettledOn(row: Row, option: string, remembers: boolean) {
\* reg:578 isPickerLocked(row: Row) {
\* reg:793 async #categorizeRow(
\* The user leaves Remember off, and never picks for a Transfer or a split here.
PickOf(s, id) ==
    LET pick == Latest(s.ops, id, "category")
    IN IF pick = None THEN None ELSE IF pick.kind = "categorize" THEN pick ELSE None
Changes(s, id, shown, option) ==
    LET now == IF PickOf(s, id) = None THEN shown.cat ELSE PickOf(s, id).cat
    IN option /= now \/ (~shown.approved /\ option /= "none")
\* The client answers the same lookup from its cache until the next transition. The model leaves
\* that out.
Uncached(id, option) == [row |-> id, cat |-> option] \notin view.looked
PickCategory(id, option) ==
    LET shown == Shown(State, id)
        pick == PickOf(State, id)
        looking == IF pick = None THEN FALSE ELSE pick.phase = "lookup"
        s == Spend(IF IsTransfer(option) THEN Begin(State) ELSE Touch(Begin(State), id), "picks")
        call == [Call(s, "categorize", {id}) EXCEPT !.revision = s.undo.revision]
    IN /\ budgets.picks < MaxPicks /\ CanTap(id) /\ option \in Options /\ Uncached(id, option)
       /\ Movable(shown) /\ (~IsBusy(State, id, shown) \/ looking)
       /\ Changes(State, id, shown, option)
       /\ Become(SaveCategory(s, call, id, shown, option), StepWith("pick", id, option))

\* reg:496 #unapprovedIn(rows: readonly Row[]) {
\* reg:236 readonly #approvable
Unapproved(ids) == {id \in ids : ~list[id].approved}
Approvable ==
    IF sel.mode THEN Unapproved(Selected(State)) ELSE Unapproved(LiveIds(State))
ApprovesScope == ~sel.mode /\ ~Filtering(view.name)

\* reg:628 #beginBulk(operation: Operation) {
BeginBulk(s, call) == [s EXCEPT !.sel.bulk = [call |-> call.id, from |-> call.from,
                                              selectVisit |-> s.sel.selectVisit]]

\* reg:929 async approveEvery() {
\* reg:251 readonly approveAllBlocked
\* reg:587 #bulkApproveOverlapsPending() {
ApproveEvery ==
    LET ids == Approvable
        s == Stir(Spend(Begin(State), "bulks"), ids)
        started == StartOp(s, IF ApprovesScope THEN "scope" ELSE "selection",
                           IF ApprovesScope THEN {} ELSE ids, "approve", "none", TRUE, "category")
        call == [Call(s, IF ApprovesScope THEN "approveAll" ELSE "approveMany", ids) EXCEPT
                    !.op = LastOp(started), !.revision = s.undo.revision, !.tracks = TRUE,
                    !.selectVisit = s.sel.selectVisit]
        sent == Send(started, call)
    IN /\ budgets.bulks < MaxBulks /\ CanAct /\ list /= None
       /\ ~BulkPending(ops, "approve") /\ ids /= {}
       /\ IF ApprovesScope
          THEN \A id \in PendingRows(ops) : IF Live(State, id) THEN list[id].approved ELSE FALSE
          ELSE \A id \in ids : ~HasPending(ops, id)
       /\ Become(IF sel.mode THEN BeginBulk(sent, call) ELSE sent, Step("approveEvery"))

\* reg:975 async categorizeSelected(option: string, approveToo: boolean) {
\* reg:243 readonly bulkCategoryBlocked
\* The user ticks "Approve them too".
CategorizeSelected(option) ==
    LET ids == {id \in Selected(State) : Movable(list[id])}
        s == Stir(Spend(Begin(State), "bulks"), ids)
        started == StartOp(s, "selection", ids, "categorize", option, TRUE, "category")
        call == [Call(s, "categorizeMany", ids) EXCEPT
                    !.cat = option, !.approves = TRUE, !.op = LastOp(started),
                    !.revision = s.undo.revision, !.tracks = TRUE, !.selectVisit = s.sel.selectVisit]
    IN /\ budgets.bulks < MaxBulks /\ CanAct /\ list /= None /\ sel.mode
       /\ option \in Options /\ ~IsTransfer(option) /\ ids /= {}
       /\ ~BulkPending(ops, "categorize") /\ \A id \in ids : ~HasPending(ops, id)
       /\ Become(BeginBulk(Send(started, call), call), StepWith("categorizeSelected", "", option))

\* reg:1023 async undo() {
\* und:82 take() {
PressUndo ==
    LET entry == ShownUndo(State)
        s == [Spend(Stir(Begin(State), entry.ids), "undos") EXCEPT !.undo.entry = None]
        call == [Call(s, IF entry.kind = "approved" THEN "unapprove" ELSE "undoCategorizeMany",
                      entry.ids) EXCEPT
                    !.undone = entry, !.origin = undo.claimed, !.revision = s.undo.revision]
    IN /\ budgets.undos < MaxUndos /\ CanAct /\ entry /= None
       /\ entry.kind /= "undone" /\ ~UndoBlocked(State)
       /\ Become(Send(s, call), Step("undo"))

\* reg:607 async startSelecting() {
PressSelect ==
    /\ budgets.selects < MaxSelects /\ CanAct /\ ~sel.mode
    /\ Become([Spend(State, "selects") EXCEPT !.sel.mode = TRUE, !.sel.selectVisit = @ + 1],
              Step("select"))

\* reg:597 select(ids: readonly TransactionId[], picked: boolean) {
\* sel:48 set(ids: readonly TransactionId[], picked: boolean) {
TickRow(id) ==
    /\ budgets.ticks < MaxTicks /\ CanAct /\ sel.mode /\ id \in Bank /\ Live(State, id)
    /\ Become([Spend(State, "ticks") EXCEPT
                 !.sel.settledIn = IF sel.ids = {} THEN view.visit ELSE @,
                 !.sel.generation = @ + 1,
                 !.sel.ids = IF id \in @ THEN @ \ {id} ELSE @ \cup {id},
                 !.facts.selections = @ + 1], StepOn("tick", id))

\* reg:614 async stopSelecting() {
\* reg:617 if (!this.#bulk?.ownsSelection()) this.#selection.clear();
PressDone ==
    LET s == [State EXCEPT !.sel.mode = FALSE]
        owned == IF sel.bulk = None THEN FALSE ELSE OwnsSelection(State, sel.bulk.from)
    IN /\ CanAct /\ sel.mode
       /\ Become(IF owned THEN s ELSE ClearSelection(s), Step("done"))

\* fil:130 change(changed: Partial<TransactionFilterValues>) {
\* hel:17 readonly #view
\* The user does not go back before the server has sent a transition. Until then the Convex
\* client still has the old list and shows it at once.
ChangeFilter ==
    LET next == IF view.name = Home THEN Away ELSE Home
        s == [NoFingers(Spend(State, "views")) EXCEPT
                !.view.name = next, !.view.visit = @ + 1, !.view.fresh = TRUE, !.held = NothingHeld, !.list = None,
                !.asked = Append(SelectSeq(@, LAMBDA ask : ask.what /= "view"), [what |-> "view"]),
                !.facts.selections = @ + 1]
    IN /\ budgets.views < MaxViews /\ CanAct /\ ~view.fresh
       /\ Become(s, StepWith("filter", "", next))

\* fil:125 set byPayee(grouped: boolean) {
GroupByPayee ==
    /\ budgets.groups < MaxGroups /\ CanAct
    /\ Become([NoFingers(Spend(State, "groups")) EXCEPT !.view.grouped = ~@, !.held = NothingHeld],
              Step("group"))

\* reg:436 mount(): () => void {
\* und:46 destroy() {
\* com:133 if (this.#host === host) this.#host = undefined;
LeavePage ==
    /\ MayDestroy /\ ~destroyed /\ editor = None
    /\ Become([NoFingers(State) EXCEPT
                 !.destroyed = TRUE, !.list = None, !.more = None,
                 !.asked = SelectSeq(@, LAMBDA ask : ask.what = "lookup"),
                 !.undo.revision = @ + 1, !.undo.claimed = undo.revision + 1,
                 !.facts.owed = {}], Step("leavePage"))

\* com:206 async #create(creation: Creation) {
\* com:221 knownServerIds: new Set([...(this.#host?.savedIds ?? []), ...this.#created]),
SendCreate(s, draft) ==
    LET own == IF On("ForgetOwnCreates") THEN {} ELSE s.created
        known == own \cup (IF s.destroyed THEN {} ELSE LiveIds(s) \cap Created)
        call == [Call(s, "create", {}) EXCEPT !.draft = draft]
    IN Send([s EXCEPT !.outgoing = Append(@, [draft |-> draft, known |-> known])], call)

\* com:239 async #revise({ row, draft, fields, shown }: Revision) {
\* reg:650 #beginEdit(row: Row, patch: RowPatch) {
\* The edit sets Category B, and saving approves.
SendRevision(s, id, draft) ==
    LET cleared == Retiring([s EXCEPT !.problem = None])
        started == SettleSheet(StartOp(Stir(cleared, {id}), "rows", {id}, "edit", "B", TRUE, "category"))
        call == [Call(cleared, "update", {id}) EXCEPT !.row = id, !.cat = "B", !.draft = draft]
    IN IF s.destroyed THEN Send(s, call)
       ELSE Send(started, [call EXCEPT !.op = LastOp(started),
                                       !.retires = cleared.undo.revision])

\* The user can add a Transaction from any page.
AddTransaction ==
    LET s == Spend(Spend(State, "creates"), "drafts")
    IN /\ budgets.creates < MaxCreates /\ (destroyed \/ ~tri.active) /\ editor = None
       /\ Become(SendCreate(s, s.budgets.drafts), Step("create"))

EditRow(id) ==
    LET s == Spend(Spend(State, "edits"), "drafts")
    IN /\ budgets.edits < MaxEdits /\ CanTap(id) /\ Movable(Shown(State, id))
       /\ ~IsBusy(State, id, Shown(State, id))
       /\ Become(SendRevision(s, id, s.budgets.drafts), StepOn("edit", id))

\* com:165 review() {
\* com:170 this.#refused = this.#refused.filter((other) => other !== kept);
ReviewDraft ==
    /\ budgets.reviews < MaxReviews /\ kept /= <<>> /\ (destroyed \/ ~tri.active) /\ editor = None
    /\ Become([Spend(State, "reviews") EXCEPT
                 !.kept = Tail(@),
                 !.editor = EditorOn("draft", Head(kept).row, Head(kept).draft)], Step("review"))

\* A kept draft goes over a plain row only. What the editor asks before it replaces a Transfer
\* or a split is not in this model.
OverPlainRow(id) ==
    /\ Movable(server[id])
    /\ \A i \in 1..Len(calls) : id \in calls[i].ids => calls[i].kind /= "split" /\ ~IsTransfer(calls[i].cat)
SaveEditor ==
    LET s == [State EXCEPT !.editor = None]
        call == [Call(State, "split", {editor.row}) EXCEPT !.row = editor.row, !.cat = "S"]
    IN /\ IF editor = None THEN FALSE
          ELSE IF editor.kind = "handOff" \/ editor.row = "" THEN ~editor.saving
               ELSE OverPlainRow(editor.row)
       /\ Become(IF editor.kind = "handOff" THEN [Send(Stir(State, {editor.row}), call) EXCEPT !.editor.saving = TRUE]
                 ELSE IF editor.row = "" THEN SendCreate(s, editor.draft)
                 ELSE SendRevision(s, editor.row, editor.draft), Step("saveEditor"))

CancelEditor ==
    /\ IF editor = None THEN FALSE ELSE ~editor.saving
    /\ Become([State EXCEPT !.editor = None, !.facts.discarded = @ \cup {editor.draft}],
              Step("cancelEditor"))

\* tri:132 open(opener: HTMLElement | null) {
\* tri:136 this.#seen.clear();
\* reg:422 onopen: () => {
\* reg:288 readonly offersTriage
TriageStart ==
    LET s == [NoFingers(Spend(State, "opens")) EXCEPT
                !.problem = None, !.held = NothingHeld,
                !.tri = [active |-> TRUE, visit |-> tri.visit + 1, queue |-> NoCards,
                         lookingUp |-> FALSE, fresh |-> FALSE,
                         seen |-> TLCEval([id \in Ids |-> None])],
                !.asked = Append(@, [what |-> "more"])]
    IN /\ budgets.opens < MaxOpens /\ CanAct /\ ~sel.mode /\ list /= None /\ ~tri.fresh
       /\ \E id \in LiveIds(State) : list[id].cat = "none"
       /\ Become(Show(s, ShowNext(NoCards, Open(s), ""), TRUE), Step("openTriage"))

\* tri:214 #ready(): Row | undefined {
\* tri:215 if (this.#lookingUp || !this.showing) return undefined;
\* tri:216 if (performance.now() - this.#changedAt < SETTLE_MS) return undefined;
\* The model waits 250 ms before every tap. The replay also taps early and sees no effect.
Card == CardOf(tri.queue)
Ready ==
    /\ budgets.cards < MaxCards /\ tri.active /\ editor = None /\ ~tri.lookingUp /\ ~destroyed
    /\ IF Card = "" THEN FALSE ELSE Found(State, Card)

ByHand(s, queue) == [Show(s, queue, TRUE) EXCEPT !.facts.owed = @ \ {Card}]

\* tri:176 pick(option: string) {
\* tri:178 if (row === undefined || this.#host.isPickerLocked(row)) return;
\* tri:179 if (option === UNCATEGORIZED_OPTION && needsCategory(row)) {
\* tri:183 if (row.transfer || row.splits) {
\* tri:250 async #save(row: Row, picked: CategoryChange) {
TriagePick(option) ==
    LET s == Spend(State, "cards")
        shown == Find(State, Card)
        call == [Call(s, "categorize", {Card}) EXCEPT !.src = "triage"]
        saving == SaveCategory([s EXCEPT !.facts.owed = @ \ {Card}], call, Card, shown, option)
        pick == PickOf(State, Card)
        looking == IF pick = None THEN FALSE ELSE pick.phase = "lookup"
        locked == IsBusy(State, Card, shown) /\ ~looking
    IN /\ Ready /\ option \in Options /\ Uncached(Card, option)
       /\ (~locked \/ On("PickOverTransfer"))
       /\ Become(IF option = "none" /\ shown.cat = "none"
                 THEN ByHand(s, Skip(tri.queue, Open(s)))
                 ELSE IF ~Movable(shown) THEN HandOff(s, Card, shown)
                 ELSE IF ~Changes(State, Card, shown, option)
                 THEN ByHand(s, Advance(tri.queue, Open(s), PayeeOf(Card)))
                 ELSE IF IsTransfer(option) THEN [saving EXCEPT !.tri.lookingUp = TRUE]
                 ELSE Leave(saving, Card, option, TRUE),
                 StepWith("triagePick", Card, option))

\* tri:197 skip() {
TriageSkip ==
    LET s == Spend(State, "cards")
    IN /\ Ready
       /\ Become(ByHand(s, Skip(tri.queue, Open(s))), Step("triageSkip"))

\* tri:201 back() {
\* tri:96 readonly canGoBack
TriageBack ==
    /\ budgets.cards < MaxCards /\ tri.active /\ editor = None /\ ~destroyed
    /\ ~tri.lookingUp /\ tri.queue.trail /= <<>>
    /\ Become(Show(Spend(State, "cards"), BackCard(tri.queue), TRUE), Step("triageBack"))

\* tri:205 split() {
TriageSplit ==
    /\ Ready /\ ~IsBusy(State, Card, Find(State, Card))
    /\ Become(HandOff(Spend(State, "cards"), Card, Find(State, Card)), Step("triageSplit"))

TriageClose ==
    /\ tri.active /\ editor = None /\ ~destroyed
    /\ Become([CloseSheet(State) EXCEPT !.facts.owed = {}], Step("closeTriage"))

(***************************************************************************)
(* What runs when a promise settles.                                       *)
(***************************************************************************)
\* reg:543 #confirm(rows: readonly TransactionId[], id: OperationId, change: OperationChange) {
\* ord:30 export function resnapshot<
Confirm(s, ids, op) ==
    LET moves == op.kind = "categorize" /\ op.phase /= "category"
        update(entry) == IF entry = None THEN None ELSE IF entry.snapshot = None THEN entry
                         ELSE [snapshot |-> IF moves THEN None ELSE Applied(entry.snapshot, op)]
    IN [s EXCEPT !.ops = SettleOp(@, op.id, "confirmed"),
                 !.held.rows = TLCEval([id \in Ids |-> IF id \in ids THEN update(@[id]) ELSE @[id]])]

\* reg:552 #refuse(row: Row, id: OperationId, startedHold: boolean) {
\* reg:554 if (startedHold && !hasPending(this.#ops, row._id)) this.#held.release(row._id);
RefuseOp(s, call) ==
    LET settled == [s EXCEPT !.ops = SettleOp(@, call.op, "refused")]
        free == ~HasPending(settled.ops, call.row)
        freed == IF free THEN LetGo(settled, call.row) ELSE settled
    IN IF call.startedHold /\ free THEN Release(freed, call.row) ELSE freed

OpOf(call, kind, phase) ==
    [id |-> call.op, kind |-> kind, cat |-> call.cat, approves |-> call.approves, phase |-> phase]

\* reg:826 const superseded = () => latest(this.#ops, row._id, 'category')?.id !== id;
Superseded(s, call) ==
    LET pick == Latest(s.ops, call.row, "category")
    IN IF pick = None THEN TRUE ELSE pick.id /= call.op

AfterApprove(s, call, ok) ==
    LET confirmed == Confirm(s, {call.row}, OpOf(call, "approve", "category"))
    IN IF ok THEN Claim(RetireAt(confirmed, {call.row}, call.revision), call,
                        Entry(call, "approved", {call.row}))
       ELSE IF s.destroyed /\ ~On("NoDestroyCheck") THEN RefuseOp(s, call)
       ELSE SetProblem(RefuseOp(s, call), "approve", call.row)

\* reg:847 const outcome = superseded() ? { kind: 'superseded' as const } : undefined;
\* reg:857 #surface(operation: Operation, row: Row, problem: string) {
\* tri:278 #afterSave(row: Row, picked: CategoryChange, result: CategorySave, sameVisit: boolean) {
\* tri:281 if (sameVisit) this.#seen.set(row._id, applied({ ...row, id: row._id }, picked.change));
AfterCategorize(s, call, ok) ==
    LET lost == Superseded(s, call)
        phase == IF IsTransfer(call.cat) THEN "transfer" ELSE "category"
        change == OpOf(call, "categorize", phase)
        saved == Confirm(RetireAt(s, {call.row}, call.retires), {call.row}, change)
        moved == IF phase = "transfer" THEN LetGo(saved, call.row) ELSE saved
        refused == RefuseOp(s, call)
    IN IF ok
       THEN IF call.src = "triage" /\ ~lost /\ call.visit = s.tri.visit
            THEN [moved EXCEPT !.tri.seen[call.row] = Applied(call.shown, change)] ELSE moved
       ELSE IF lost THEN refused
       ELSE IF call.src = "triage" THEN RefusePick(refused, call.row, call.visit)
       ELSE IF s.destroyed /\ ~On("NoDestroyCheck") THEN refused
       ELSE SetProblem(refused, IF InView(s, call.from) THEN "pick" ELSE "late", call.row)

\* reg:779 async #linksAnImport(row: Row, option: string) {
\* reg:830 if (superseded()) return { kind: 'superseded' };
\* reg:832 this.#ops = settle(this.#ops, id, 'abandoned');
\* reg:836 this.#ops = updatePhase(this.#ops, id, 'transfer');
\* reg:807 if (!operation.inView()) return;
\* tri:255 if (this.#visit === visit) this.#leave(row, picked.change.option);
\* tri:287 this.#handOff(row, picked.change.option);
\* The other Account of T1 holds an import that the Transfer could link to.
AfterLookup(s, call) ==
    LET sameVisit == call.visit = s.tri.visit
        abandoned == [s EXCEPT !.ops = SettleOp(@, call.op, "abandoned"),
                               !.tri.lookingUp = IF call.src = "triage" /\ sameVisit THEN FALSE ELSE @]
        moving == [s EXCEPT !.ops = UpdatePhase(@, call.op, "transfer")]
        left == IF call.src = "triage" /\ (sameVisit \/ On("LeaveAnyVisit"))
                THEN Leave(moving, call.row, call.cat, sameVisit) ELSE moving
        holds == call.src = "register"
        sent == [call EXCEPT !.id = s.budgets.calls + 1,
                             !.startedHold = holds /\ StartsHold(left, call.row)]
    IN IF Superseded(s, call) THEN s
       ELSE IF call.cat = "T0" THEN Send(IF holds THEN Hold(left, call.row) ELSE left, sent)
       ELSE IF call.src = "triage"
       THEN HandOff(abandoned, call.row, call.shown)
       ELSE IF InView(s, call.from) THEN HandOff(abandoned, call.row, call.shown)
       ELSE abandoned

\* reg:622 #finishSelecting(operation: Operation) {
\* reg:624 if (this.#bulk === operation && this.#bulkSelectVisit === this.#selectVisit)
\* und:75 clearSelection: () => {
FinishSelecting(s, call) ==
    LET mine == IF s.sel.bulk = None THEN FALSE ELSE s.sel.bulk.call = call.id
        ends == IF ~mine THEN FALSE
                ELSE On("EndAnyVisit") \/ s.sel.bulk.selectVisit = s.sel.selectVisit
        cleared == ClearSelection(s)
        strays == \/ s.sel.ids /= {} /\ s.facts.selections /= call.selections
                  \/ ends /\ s.sel.mode /\ s.sel.selectVisit /= call.selectVisit
    IN [cleared EXCEPT !.sel.mode = IF ends THEN FALSE ELSE @,
                       !.sel.bulk = IF mine THEN [@ EXCEPT !.from = Mark(cleared)] ELSE @,
                       !.facts.strayedSelection = @ \/ strays]

\* reg:956 operation.retireOverlapping(approved.value);
\* reg:1007 operation.retireOverlapping(saved.value.changes.map(({ transactionId }) => transactionId));
\* reg:958 if (!operation.ownsSelection()) {
\* reg:963 const undoable = operation.claimUndo({
ChangedBy(call) == {call.changes[i].id : i \in 1..Len(call.changes)}
\* reg:955 this.#confirm(transactionIds ?? approved.value, id, change);
\* reg:1006 this.#confirm(transactionIds, id, change);
AfterBulk(s, call, ok) ==
    LET op == OpOf(call, IF call.kind = "categorizeMany" THEN "categorize" ELSE "approve", "category")
        acted == IF On("BulkLeavesHeld") THEN {}
                 ELSE IF call.kind = "approveAll" THEN ChangedBy(call) ELSE call.ids
        settled == IF ok THEN Confirm(s, acted, op)
                   ELSE [s EXCEPT !.ops = SettleOp(@, call.op, "refused")]
        failed == [settled EXCEPT !.sel.bulk = None]
        changed == ChangedBy(call)
        retired == RetireAt(settled, changed, call.revision)
        finished == FinishSelecting(retired, call)
        claims == [call EXCEPT !.from = Mark(finished)]
        kind == IF call.kind = "categorizeMany" THEN "categorized" ELSE "approved"
        owns == OwnsSelection(s, call.from) \/ On("ClearAnySelection")
    IN IF ~ok THEN IF InView(s, call.from) THEN SetProblem(failed, "bulk", call.kind) ELSE failed
       ELSE IF ~owns THEN retired
       ELSE IF kind = "categorized" /\ changed = {} THEN finished
       ELSE Claim(finished, claims, Entry(claims, kind, changed))

\* und:92 putBack: ()
\* reg:1044 if (!operation.claimUndo({ kind: 'undone', text: restored.value })) return;
AfterUndo(s, call, ok) ==
    LET retired == (s.destroyed /\ ~On("NoDestroyCheck")) \/ IsRetired(s, call.undone.ids, call.origin)
        superseded == s.undo.entry /= None \/ call.revision <= s.undo.claimed
        back == IF retired \/ superseded THEN s ELSE [s EXCEPT !.undo.entry = call.undone]
    IN IF ok THEN Claim(s, call, Entry(call, "undone", {}))
       ELSE IF retired \/ ~InView(s, call.from) THEN back ELSE SetProblem(back, "undo", "")

\* com:229 this.#outgoing = this.#outgoing.filter((entry) => entry.tempId !== tempId);
\* com:230 this.#keep({ row: undefined, draft, problem: refusalOf(created.error, 'Save') });
\* com:233 this.#created = new Set([...this.#created, created.value]);
\* com:234 this.#outgoing = resolveOutgoing(this.#outgoing, tempId, created.value);
Keep(s, call) ==
    IF On("DropRefusedDraft") THEN s
    ELSE [s EXCEPT !.kept = Append(@, [draft |-> call.draft, row |-> call.row])]
AfterCreate(s, call, ok) ==
    IF ok THEN [s EXCEPT !.outgoing = ResolveOutgoing(@, call.draft, call.changes[1].id),
                         !.created = @ \cup {call.changes[1].id},
                         !.facts.saved = @ \cup {call.draft}]
    ELSE Keep([s EXCEPT !.outgoing = SelectSeq(@, LAMBDA entry : entry.draft /= call.draft)], call)

\* reg:659 #settleEdit(id: OperationId, outcome: EditOutcome) {
\* reg:661 if (edit === undefined || this.#destroyed) return;
\* com:246 if (!saved.ok) this.#keep({ row, draft, problem: refusalOf(saved.error, 'Save') });
AfterUpdate(s, call, ok) ==
    LET silent == s.destroyed \/ call.op = 0
        retired == RetireAt(s, {call.row}, call.retires)
        confirmed == Confirm(retired, {call.row}, OpOf(call, "edit", "category"))
        saved == LetGo(Release(confirmed, call.row), call.row)
    IN IF ok THEN [(IF silent THEN s ELSE saved) EXCEPT !.facts.saved = @ \cup {call.draft}]
       ELSE Keep(IF silent THEN s ELSE SettleSheet(RefuseOp(s, call)), call)

\* reg:469 ondone: (message, row) => {
\* reg:475 this.#undo.retiring()([row._id]);
AfterSplit(s, call, ok) ==
    LET retiring == Retiring(s)
        done == Release(RetireAt(retiring, {call.row}, retiring.undo.revision), call.row)
    IN IF ~ok THEN [s EXCEPT !.editor.saving = FALSE]
       ELSE [Stir(done, {call.row}) EXCEPT !.editor = None]

Settle(s, call, ok) ==
    CASE call.kind = "approve" -> AfterApprove(s, call, ok)
      [] call.kind = "categorize" -> AfterCategorize(s, call, ok)
      [] call.kind \in {"approveMany", "approveAll", "categorizeMany"} -> AfterBulk(s, call, ok)
      [] call.kind \in {"unapprove", "undoCategorizeMany"} -> AfterUndo(s, call, ok)
      [] call.kind = "create" -> AfterCreate(s, call, ok)
      [] call.kind = "update" -> AfterUpdate(s, call, ok)
      [] call.kind = "split" -> AfterSplit(s, call, ok)

\* The answer to a request tells the page about rows that its list does not hold.
Tell(s, call) ==
    [s EXCEPT !.facts.told = TLCEval([id \in Ids |->
        IF id \notin ChangedBy(call) \/ Live(s, id) THEN @[id]
        ELSE call.changes[CHOOSE i \in 1..Len(call.changes) : call.changes[i].id = id].after])]
RECURSIVE SettleEach(_, _)
SettleEach(s, done) ==
    IF done = <<>> THEN s
    ELSE SettleEach(Settle([Tell(s, Head(done)) EXCEPT !.facts.confirmed = @ \cup
                               {[call |-> Head(done).id, acted |-> Head(done).acted, undoes |-> Head(done).undone /= None,
                                 ids |-> ChangedBy(Head(done))]}],
                           Head(done), TRUE), Tail(done))
RECURSIVE LookedUp(_, _)
LookedUp(s, looked) ==
    IF looked = <<>> THEN s ELSE LookedUp(AfterLookup(s, Head(looked)), Tail(looked))
RECURSIVE AnswerEach(_, _)
AnswerEach(s, asks) ==
    IF asks = <<>> THEN s
    ELSE AnswerEach(IF Head(asks).what = "lookup" THEN LookedUp(s, Head(asks).calls) ELSE s, Tail(asks))

(***************************************************************************)
(* What the server and the network do.                                     *)
(***************************************************************************)
IsNext(i) == calls[i].status = "sent" /\ \A j \in 1..(i - 1) : calls[j].status /= "sent"

\* The rows a request changes, each with its row before and after.
\* srv:765 export const approve = mutation({
\* srv:544 export const categorize = mutation({
\* srv:789 export const approveMany = mutation({
\* srv:776 export const approveAll = mutation({
\* srv:600 export const categorizeMany = mutation({
\* srv:814 export const unapprove = mutation({
\* srv:665 export const undoCategorizeMany = mutation({
\* srv:468 export const create = mutation({
\* srv:513 export const update = mutation({
Undone(call, id) ==
    LET record == call.undone.changes[CHOOSE i \in 1..Len(call.undone.changes) :
                                        call.undone.changes[i].id = id]
        now == server[id]
        ours == now.cat = call.undone.cat /\ record.before.cat /= call.undone.cat
    IN [cat |-> IF ours THEN record.before.cat ELSE now.cat,
        approved |-> now.approved /\ ~(record.after.approved /\ ~record.before.approved)]
AfterCommit(call, id) ==
    LET now == server[id]
    IN CASE call.kind \in {"approve", "approveMany", "approveAll"} -> [now EXCEPT !.approved = TRUE]
         [] call.kind = "categorize" ->
              [cat |-> IF IsTransfer(call.cat) THEN "T" ELSE call.cat,
               approved |-> now.approved \/ call.cat /= "none"]
         [] call.kind = "categorizeMany" -> [cat |-> call.cat, approved |-> TRUE]
         [] call.kind = "unapprove" -> [now EXCEPT !.approved = FALSE]
         [] call.kind = "undoCategorizeMany" -> Undone(call, id)
         [] call.kind \in {"update", "split"} -> [cat |-> call.cat, approved |-> TRUE]
         [] call.kind = "create" -> [cat |-> "A", approved |-> TRUE]
NextCreated == IF server["n1"] = None THEN "n1" ELSE "n2"
Touched(call) ==
    IF call.kind = "create" THEN {NextCreated}
    ELSE IF call.kind = "approveAll" THEN {id \in Bank : ~server[id].approved} ELSE call.ids

\* req:156 We have to wait to resolve the request promise until after we transition
\* `late` says that the answer to the request is still on its way. Answers keep their order.
\* led:312 transferAccountId !== other.accountId ||
\* led:393 if (existing.split === true) {
\* A plain pick does not replace a Transfer or a split that the server already has.
Rejects(call) == call.kind = "categorize" /\ server[call.row].cat \in {"T", "S"}

CommitMutation(late) ==
    \E i \in 1..Len(calls) :
        LET call == calls[i]
            touched == SelectSeq(Newest, LAMBDA id : id \in Touched(call))
            changed == SelectSeq(touched, LAMBDA id : server[id] /= AfterCommit(call, id))
            record == TLCEval([k \in 1..Len(changed) |-> [id |-> changed[k], before |-> server[changed[k]],
                                                  after |-> AfterCommit(call, changed[k])]])
            s == IF late THEN Spend(State, "late") ELSE State
        IN /\ IsNext(i) /\ ~Rejects(call)
           /\ IF late THEN budgets.late < MaxLate
              ELSE \A j \in 1..Len(calls) : calls[j].status /= "unheard"
           /\ Become([s EXCEPT
                !.server = TLCEval([id \in Ids |-> IF id \in SetOf(changed) THEN AfterCommit(call, id) ELSE @[id]]),
                !.calls[i] = [call EXCEPT !.status = IF late THEN "unheard" ELSE "committed",
                                          !.changes = record]],
                Step(IF late THEN "commitLate" ELSE "commit"))

HearCommit ==
    \E i \in 1..Len(calls) :
        /\ calls[i].status = "unheard" /\ \A j \in 1..(i - 1) : calls[j].status /= "unheard"
        /\ Become([State EXCEPT !.calls[i].status = "committed"], Step("hear"))

\* req:137 We can resolve Mutation failures immediately since they don't have any
\* A refusal reaches the page before a transition that carries the commits made ahead of it.
Refuse(i, s, step) ==
    LET call == calls[i]
        dropped == [s EXCEPT !.calls = SelectSeq(@, LAMBDA other : other.id /= call.id),
                             !.facts.refused = @ \cup {call.id}]
    IN /\ IsNext(i) /\ \A j \in 1..(i - 1) : calls[j].status /= "unheard"
       /\ Become(Settle(dropped, call, FALSE), step)

RefuseMutation ==
    \E i \in 1..Len(calls) :
        /\ budgets.refusals < MaxRefusals /\ ~Rejects(calls[i])
        /\ Refuse(i, Spend(State, "refusals"), Step("refuse"))

RejectMutation == \E i \in 1..Len(calls) : Rejects(calls[i]) /\ Refuse(i, State, Step("reject"))

\* row:145 #arrive() {
\* reg:488 #settle() {
Listing(s, answered) == s.list /= None \/ "view" \in answered
\* row:113 this.#first = usePaginatedQuery(
\* row:123 this.#second = usePaginatedQuery(
\* pag:77 const arrive = () => {
\* pag:79 queueMicrotask(() => {
\* The register without a filter is two lists: Unapproved, then Approved. The client updates them
\* one by one, and #arrive runs once both have their new rows. SettleMidAnswer runs it between
\* them, when a row that was just approved has left the first list and is not yet in the second.
FirstPart(s) ==
    TLCEval([id \in Ids |->
        IF s.server[id] /= None /\ ~ApprovedIn(s.server, id) THEN s.server[id]
        ELSE IF s.list[id] /= None /\ ApprovedIn(s.list, id) THEN s.list[id] ELSE None])
Arrive(s, answered) ==
    LET parts == s.list /= None /\ ~Filtering(s.view.name) /\ On("SettleMidAnswer")
        begun == IF parts THEN SettleSheet([s EXCEPT !.list = FirstPart(s)]) ELSE s
        lists == [begun EXCEPT
            !.list = IF Listing(s, answered) THEN Answer(s.view.name, s.server) ELSE None,
            !.more = IF @ /= None \/ "more" \in answered THEN MoreAnswer(s.view.name, s.server) ELSE None,
            !.facts.told = TLCEval([id \in Ids |-> IF Listing(s, answered) /\ Admits(s.view.name, s.server[id])
                                                   THEN s.server[id] ELSE @[id]])]
        settled == IF lists.list = None THEN lists ELSE SettleSelection(lists)
        done == IF lists.list = None /\ lists.more = None THEN settled ELSE SettleSheet(settled)
        card == CardOf(s.tri.queue)
        strays == s.tri.active /\ card /= "" /\ CardOf(done.tri.queue) /= card
                  /\ card \in SetOf(Open(done))
    IN [done EXCEPT !.facts.strayedCard = @ \/ strays]

\* cli:467 case "Transition": {
\* cli:472 const completedRequests = this.requestManager.removeCompleted(
\* cli:475 this.notifyOnQueryResultChanges(completedRequests);
\* req:169 removeCompleted(ts: Long)
\* The lists change in this stretch of code. Their arrivals run in the first microtasks after it,
\* before the continuations of the saves, which pass through more promises.
\* A transition answers the oldest subscriptions, so it can leave the newest one open.
\* A lookup passes through more promises than a save, so the saves settle first.
ReceiveTransition ==
    \E n \in 0..Len(asked) :
        LET answered == SubSeq(asked, 1, n)
            open == SelectSeq(calls, LAMBDA call : call.status /= "committed")
            heard == SelectSeq(calls, LAMBDA call : call.status = "committed")
            mayPick == budgets.picks < MaxPicks \/ budgets.cards < MaxCards
            looks == {i \in 1..n : mayPick /\ asked[i].what = "lookup"}
            told == [State EXCEPT
                !.asked = SubSeq(@, n + 1, Len(@)), !.view.fresh = FALSE, !.tri.fresh = FALSE,
                !.view.looked = {[row |-> asked[i].calls[1].row, cat |-> asked[i].calls[1].cat] : i \in looks},
                !.calls = TLCEval([i \in 1..Len(open) |->
                             [open[i] EXCEPT !.arrived = open[i].status = "unheard"]])]
            arrived == Arrive(told, {answered[i].what : i \in 1..n})
        IN /\ n > 0 \/ \E i \in 1..Len(calls) :
                 calls[i].status = "committed" \/ (calls[i].status = "unheard" /\ ~calls[i].arrived)
           /\ Become(AnswerEach(SettleEach(arrived, heard), answered),
                     [Step("transition") EXCEPT !.count = n])

(***************************************************************************)
(* Behaviour.                                                              *)
(***************************************************************************)
Table == [id \in Ids |-> IF id \in Created THEN None
                         ELSE [cat |-> IF id \in Categorized THEN "A" ELSE "none",
                               approved |-> id \in Approved]]

Start == [
    view |-> [name |-> Home, visit |-> 1, grouped |-> FALSE, fresh |-> FALSE, looked |-> {}],
    list |-> Answer(Home, Table), more |-> None, asked |-> <<>>, server |-> Table,
    ops |-> <<>>, held |-> NothingHeld,
    undo |-> [entry |-> None, revision |-> 0, claimed |-> 0, retiredAt |-> [id \in Ids |-> 0]],
    sel |-> [ids |-> {}, generation |-> 0, settledIn |-> 1, mode |-> FALSE, selectVisit |-> 0,
             bulk |-> None],
    problem |-> None,
    tri |-> [active |-> FALSE, visit |-> 0, queue |-> NoCards, lookingUp |-> FALSE, fresh |-> FALSE,
             seen |-> [id \in Ids |-> None]],
    outgoing |-> <<>>, created |-> {}, kept |-> <<>>, editor |-> None, destroyed |-> FALSE, calls |-> <<>>,
    budgets |-> [calls |-> 0, ops |-> 0, approves |-> 0, picks |-> 0, edits |-> 0, bulks |-> 0,
                 undos |-> 0, ticks |-> 0, selects |-> 0, views |-> 0, groups |-> 0,
                 creates |-> 0, drafts |-> 0, reviews |-> 0, opens |-> 0, cards |-> 0,
                 refusals |-> 0, late |-> 0],
    facts |-> [told |-> Table, last |-> [id \in Ids |-> 0], refused |-> {}, confirmed |-> {},
               selections |-> 0, strayedSelection |-> FALSE, strayedCard |-> FALSE,
               fingers |-> [id \in Ids |-> None], stirred |-> {}, saved |-> {}, discarded |-> {},
               owed |-> {}, spoke |-> FALSE]]

Init ==
    /\ view = Start.view /\ list = Start.list /\ more = None /\ asked = <<>>
    /\ server = Start.server /\ ops = <<>> /\ held = Start.held /\ undo = Start.undo
    /\ sel = Start.sel /\ problem = None /\ tri = Start.tri /\ outgoing = <<>> /\ created = {}
    /\ kept = <<>>
    /\ editor = None /\ destroyed = FALSE /\ calls = <<>> /\ budgets = Start.budgets
    /\ facts = Start.facts /\ page = Page(Start) /\ did = Step("start")

TapApprove == \E id \in Bank : ApproveRow(id)
TapCategory == \E id \in Bank, option \in Options : PickCategory(id, option)
TapBulkCategory == \E option \in Options : CategorizeSelected(option)
TapTick == \E id \in Bank : TickRow(id)
TapEdit == \E id \in Bank : EditRow(id)
TapCard == \E option \in Options : TriagePick(option)
Commit == \E late \in BOOLEAN : CommitMutation(late)

\* Every step uses up a bound, so a run always ends.
Finished == calls = <<>> /\ asked = <<>> /\ UNCHANGED vars

Next ==
    \/ TapApprove \/ TapCategory \/ ApproveEvery \/ TapBulkCategory \/ PressUndo
    \/ PressSelect \/ TapTick \/ PressDone \/ ChangeFilter \/ GroupByPayee \/ LeavePage
    \/ AddTransaction \/ TapEdit \/ ReviewDraft \/ SaveEditor \/ CancelEditor
    \/ TriageStart \/ TapCard \/ TriageSkip \/ TriageBack \/ TriageSplit \/ TriageClose
    \/ Commit \/ HearCommit \/ RefuseMutation \/ RejectMutation \/ ReceiveTransition
    \/ Finished

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* Properties.                                                             *)
(***************************************************************************)
RECURSIVE Expect(_, _, _)
\* What the server last told the page, with the user's single-row changes on top, in the
\* order the user made them. It does not read the operations ledger. A list tells the page
\* about the rows in it. A row that leaves the list says nothing about its new values.
Expect(id, saved, sent) ==
    IF sent = <<>> THEN saved
    ELSE LET call == Head(sent)
             next == CASE id \notin call.ids \/ (call.arrived /\ Live(State, id)) -> saved
                       [] call.kind = "approve" -> [saved EXCEPT !.approved = TRUE]
                       [] call.kind = "update" -> [cat |-> call.cat, approved |-> TRUE]
                       [] call.kind = "categorize" /\ ~IsTransfer(call.cat) ->
                            [cat |-> call.cat, approved |-> saved.approved \/ call.approves]
                       [] OTHER -> saved
         IN Expect(id, next, Tail(sent))

ShowsExpected(shown) ==
    LET wanted == Expect(shown.id, facts.told[shown.id], calls)
        inEditor == IF editor = None THEN FALSE ELSE editor.saving /\ editor.row = shown.id
    IN inEditor \/ (shown.cat = wanted.cat /\ shown.approved = wanted.approved)
WasRefused(id) == facts.last[id] \in facts.refused

\* A row shows the newest change that the user made to it. An older answer never replaces it.
\* A split that is still saving is no change yet: its editor stays open until the answer.
LatestWins ==
    \A i \in 1..Len(page.rows) : ~WasRefused(page.rows[i].id) => ShowsExpected(page.rows[i])

\* When the server refuses the newest change, the row shows what it showed without it.
RefusalRestores ==
    \A i \in 1..Len(page.rows) : WasRefused(page.rows[i].id) => ShowsExpected(page.rows[i])

\* Undo appears only for a change that the server confirmed to the page.
UndoOnlyConfirmed ==
    undo.entry = None \/ \E done \in facts.confirmed : done.call = undo.entry.call

\* Undo never covers a row that a newer confirmed change touched. Newer is the order in which
\* the user acted: a Transfer lookup can send an older pick after a newer action. To undo
\* another action is not such a change, because it leaves this action in place.
UndoOwnership ==
    undo.entry = None \/ destroyed \/ ~\E done \in facts.confirmed :
        ~done.undoes /\ done.acted > undo.entry.acted /\ done.ids \cap undo.entry.ids /= {}

\* A bulk action clears only the selection it acted on, and ends only the Select visit it
\* began in.
SelectionOwnership == ~facts.strayedSelection

\* A row that the user approved or categorized on its own stays in its place among the rows
\* that nothing else changed.
NoMoveUnderFinger ==
    LET shown == Listed(State)
        stays(id) ==
            /\ id \in SetOf(shown)
            /\ \A other \in (SetOf(facts.fingers[id]) \cap SetOf(shown)) \ (facts.stirred \cup {id}) :
                  Before(facts.fingers[id], id, other) <=> Before(shown, id, other)
    IN list = None \/ \A id \in Ids : facts.fingers[id] = None \/ stays(id)

\* Every draft that the user submitted is saved, on its way, kept for Review, open in the
\* editor, or discarded by the user.
NoLostDraft ==
    \A draft \in 1..budgets.drafts :
        \/ draft \in facts.saved \/ draft \in facts.discarded
        \/ \E i \in 1..Len(calls) : calls[i].draft = draft
        \/ \E i \in 1..Len(kept) : kept[i].draft = draft
        \/ IF editor = None THEN FALSE ELSE editor.draft = draft

\* A loaded register shows each added Transaction once: as its saved row or as its
\* outgoing row.
NoDuplicateCreate ==
    (page.loaded /\ ~view.grouped /\ view.name /= "waiting") =>
        page.outgoing + Cardinality(LiveIds(State) \cap Created)
            = Cardinality({draft \in 1..budgets.drafts :
                  \/ \E i \in 1..Len(calls) : calls[i].kind = "create" /\ calls[i].draft = draft})
              + Cardinality({id \in Created : server[id] /= None
                  /\ ~\E i \in 1..Len(calls) : calls[i].kind = "create" /\ calls[i].status /= "sent"
                                               /\ calls[i].changes[1].id = id})

\* After the user leaves the page, it sets no error, offers no Undo and opens no editor.
SilentAfterDestroy == ~facts.spoke

\* A refused sheet pick waits in the sheet with its reason until the user acts on that card,
\* or the page shows the reason.
RefusalReturns == \A id \in facts.owed : tri.active /\ id \in SetOf(tri.queue.refused)

\* The card in the sheet changes only when the user acts or its row no longer needs a
\* Category.
CardMovesByHand == ~facts.strayedCard

\* The page never asks the server to put a Category over a Transfer or a split that it already
\* has. RejectMutation is what the server does with such a request.
NeverRejects == ~\E i \in 1..Len(calls) : IsNext(i) /\ Rejects(calls[i])
=============================================================================
