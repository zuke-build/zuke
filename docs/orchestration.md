# Orchestration: waits & suspend/resume

A deployment pipeline often has to **pause for something outside the build** —
manual QA sign-off, a soak period, another system's callback — and continue
later, possibly days later and in a different process. Zuke models this as a
**wait**: a target suspends the run until an external event occurs; the run's
state is saved to the [state store](./state.md), and it is resumed when the
event happens.

The lifecycle has two halves: a run **suspends** at a wait, and is later
**resumed** — see [Resuming a suspended run](#resuming-a-suspended-run) below.

## Declaring a wait — `.waitsFor()`

`.waitsFor()` makes a target a **gate**: it has no body, and the run proceeds
past it only once its trigger is satisfied.

```ts
import { Build, externalSignal, target } from "@zuke/core";

class Deploy extends Build {
  deployToSit = target().executes(async (ctx) => {
    await applyToSit();
    await ctx.state.set({ at: "sit-7" }); // survives the suspend (see below)
  });

  awaitTesting = target()
    .dependsOn(this.deployToSit)
    .waitsFor((s) =>
      s.on(externalSignal("testing-approved"))
        .timeout("72h")
        .onTimeout(() => this.rollback)
    );

  promoteToProd = target()
    .dependsOn(this.awaitTesting)
    .executes((ctx) => {
      const approval = ctx.signals.get("testing-approved"); // the signal payload
      promote(approval?.data);
    });

  rollback = target().executes(() => rollBackSit());
}
```

`.waitsFor((s) => …)` is a fluent settings lambda ([like the rest](./locks.md)):

- **`s.on(trigger)`** — the event to wait for. Two triggers ship:
  - **`externalSignal(name)`** — satisfied when a signal named `name` is
    delivered to the run. Its JSON payload is exposed to later target bodies
    through `ctx.signals`.
  - **`resumeWhen(fn, { interval? })`** — satisfied when an async predicate
    returns `true`. Zuke doesn't poll on its own; the predicate is re-checked on
    each resume, so a cron or webhook drives it.
  - **`githubWorkflow((g) => …)`** — dispatches a GitHub Actions workflow (often
    in another repo) and is satisfied when it finishes; see
    [below](#waiting-for-an-external-github-workflow). A third-party trigger
    from [`@zuke/gh`](../packages/gh/README.md), built on the exported
    `WaitTrigger` / `WaitContext` seam — you can write your own the same way.
- **`s.timeout("72h")`** — an optional deadline. Its purpose and enforcement
  (running `onTimeout`) arrive with the resume half.
- **`s.onTimeout(() => this.rollback)`** — what a timed-out wait does: a
  **thunk** returning a sibling compensation target, or `"fail"` /
  `"cancel-run"`. A thunk because the compensation is usually declared _below_
  the waiting target, and fields initialise top-to-bottom.

### Waiting for an external GitHub workflow

[`@zuke/gh`](../packages/gh/README.md)'s `githubWorkflow` trigger dispatches a
GitHub Actions workflow and suspends until it finishes — replacing hand-rolled
"dispatch, then poll `gh run list`" glue:

```ts
import { Build, run, target } from "@zuke/core";
import { githubWorkflow, readWorkflowResult } from "@zuke/gh";

class Release extends Build {
  e2e = target().waitsFor((s) =>
    s.on(
      githubWorkflow((g) => g.repo("acme/app").workflow("e2e.yml").ref("main")),
    )
      .timeout("2h").onTimeout(() => this.rollback)
  );
  ship = target().dependsOn(this.e2e).executes((ctx) => {
    // The gate publishes its result to its own state — read it via stateOf.
    const result = readWorkflowResult(ctx.stateOf("e2e"));
    if (!result?.passed) throw new Error("e2e suite failed");
  });
  rollback = target().executes(() => rollBack());
}
```

- **Dispatch-once, then poll.** On first reach it records a correlation marker
  in the gate's durable state, dispatches, and suspends. Each `resume --check`
  polls the run; a resume in a **different process** never re-dispatches,
  because the marker persisted with the run. The marker is written **before**
  the dispatch call, so a process killed mid-dispatch still re-polls rather than
  starting a second workflow; the cost of that ordering is the mirror case — a
  dispatch that never landed is reported when the discovery window elapses,
  instead of immediately.
- **Correlation.** `workflow_dispatch` returns no run id, so by default the
  trigger passes a marker input (default `zuke_marker`) and matches it against
  the run's display title — the dispatched workflow must echo it into
  `run-name`: `run-name: ${{ inputs.zuke_marker }}`. A workflow you can't modify
  (the long tail of repos you don't own) correlates **best-effort** with
  `.correlate("created-window")`: the trigger claims the `workflow_dispatch` run
  on the dispatch ref created just after dispatch, and fails loudly if two
  candidates share the window.

  **A marker is not proof of identity.** The workflow echoes it into a title
  anyone who can list the runs can read, and anyone who can dispatch that
  workflow can raise a run wearing it. So a marked run is adopted only if it is
  also a `workflow_dispatch`, on the ref this gate dispatched, created no
  earlier than the dispatch — the same three facts created-window mode matches
  on, which is why both modes now share one predicate. Two runs surviving that
  is a refusal, not a coin toss, and the identity is re-checked on the run the
  gate finally reads its result from, so a resume in another process cannot
  inherit a stale id. What that leaves is the holder of `actions: write` on the
  workflow's repository, who can dispatch it on the same ref and produce a run
  genuinely indistinguishable from ours. Branch protection does **not** help — a
  `workflow_dispatch` is not gated by it — so when a gate authorizes something
  in a different trust domain, narrow who holds that permission, or put the
  workflow behind an environment with required reviewers, or have the workflow
  check its own `github.actor`.
- **Fast-fail.** If no run is identified within a short discovery window
  (`.discoveryTimeout(...)`, default one minute), the gate fails with guidance
  instead of eating the whole `.timeout()` — so a workflow that silently never
  echoes the marker surfaces in ~a minute. The deadline is measured from the
  persisted dispatch time, so it holds across a suspend/resume.
- **Result.** On completion the per-job conclusions (`{ passed, jobs: [{ name,
  conclusion, url }] }`) are written to the gate target's state; a dependent
  reads them with `readWorkflowResult(ctx.stateOf("<gate>"))` and branches on a
  failed suite.
- **Auth** uses `GH_TOKEN` / `GITHUB_TOKEN`; the GitHub API is an injectable
  transport, so it is testable without a real GitHub.

#### The dispatched workflow's contract

The gate is only half the wiring. Three requirements on the **target** workflow
are load-bearing — each is a deterministic dispatch `422` or a gate that hangs
until timeout:

```yaml
# .github/workflows/e2e.yml — in the repo being dispatched
on:
  workflow_dispatch:
    inputs:
      zuke_marker: {
        required: false,
      } # rename → .markerInput("name") on the gate
# any `required: true` input here must be supplied via .inputs(...) below
run-name: ${{ inputs.zuke_marker }} # the ENTIRE run-name; equality, not substring
```

- **Marker input name.** The correlation marker is dispatched as an input named
  `zuke_marker` by default. GitHub `422`s a dispatch carrying an input the
  workflow does not declare, so a workflow that names its marker input anything
  else rejects the dispatch outright — declare `zuke_marker`, or point the gate
  at your name with `.markerInput("<name>")`.
- **Required inputs.** Every `required: true` input on the target workflow must
  be supplied from the gate with `.inputs({ … })` / `.input(name, value)`, or
  the dispatch `422`s. The settings lambda is evaluated when the build is
  defined and has **no access to run state** (`ctx.state`) — it can read params
  but not a value an earlier target recorded in run state, so an input whose
  value is produced at run time needs a custom `WaitTrigger`.
- **Strict run-name equality.** Marker correlation matches `display_title ===
  marker` — **exact equality, not substring**. A decorated run-name like
  `run-name: E2E [${{ inputs.zuke_marker }}]` dispatches fine and then never
  correlates, so the gate just times out. Echo the marker as the workflow's
  _entire_ `run-name:`, or switch to `.correlate("created-window")`.

## What suspend does

When the scheduler reaches a wait whose trigger is **not** satisfied:

1. The target is recorded **`waiting`**, with its `waitingFor` (the trigger, the
   deadline, and the timeout disposition).
2. The run is recorded **`suspended`**.
3. Targets **behind** the wait stay `pending` (a resume will run them);
   **independent** branches run to completion.
4. The process prints where the run was saved and **exits 0** — a suspended run
   has not failed.

However the wait ends — satisfied, timed out, or the run cancelled under it —
the target settles and its `waitingFor` goes with the `waiting` status. Both
cancellation paths reach the parked target even though no process was running it
— the executor's own abort and an out-of-process `zuke cancel` alike — recording
it `skipped`, so a terminal run never leaves a target claiming to wait for
something nobody will send.

A satisfied trigger, by contrast, passes straight through: the gate is
`succeeded` and its dependents run in the same process.

Because a wait must be resumable, **it requires a state store** — a build that
uses `.waitsFor()` turns on the `.zuke/runs` filesystem store by default (like
locks). Declaring a wait with state disabled fails with a friendly error.

## Resuming a suspended run

Deliver the awaited event with `zuke resume`:

```sh
# Satisfy an externalSignal wait, with an optional JSON payload:
zuke resume <run-id> --signal testing-approved --data '{"by":"qa"}'

# Re-check predicate (resumeWhen) waits and enforce timeouts — the cron/webhook
# entry point; sweeps every suspended run when no id is given:
zuke resume --check [<run-id>]
```

Resuming:

1. **Delivers the signal** (if any) into the record and transitions the run
   `suspended → running` with a **compare-and-swap, so exactly one resumer
   wins**. A loser gets a clean `AlreadyResumedError` (`run X was already
   resumed by …`) and exits non-zero — safe to run the same resume from a
   retrying cron.
2. **Re-instantiates the build**, re-resolves parameters from the record (CLI
   may override non-secret ones; secrets re-resolve from the environment, and a
   record's value for a secret parameter is ignored), and **verifies the graph
   still matches** the suspended run — a changed graph (added/removed/re-wired
   targets) is a hard error unless you pass `--force-graph`.
3. **Re-runs only what hadn't succeeded.** Targets recorded `succeeded` are
   seeded as done and skipped; the wait re-evaluates its trigger (now satisfied)
   and the run continues — possibly suspending again at a later wait.

Programmatically, `resumeRun(build, { runId, signal, data })` and
`resumeCheck(build, { runId? })` do the same.

### Timeouts

A wait past its `timeout` deadline **times out** instead of resuming, honouring
its recorded `onTimeout` disposition:

- **`"fail"`** (the default) — the waiting target is failed and the run fails.
- **`"cancel-run"`** — the run is **cancelled**: every succeeded target's
  compensation runs (see [Cancellation](#cancellation--compensation--oncancel))
  and the record settles `cancelled`. This is what unwinds a stuck deploy → wait
  and releases its locks, rather than leaving them held until their TTL. The
  gate settles `skipped`, carrying the deadline it missed as its error — so the
  record still tells a missed deadline apart from an operator's `zuke cancel`.
- **a sibling target** (`.onTimeout(() => this.rollback)`) — that specific
  target runs as a compensation, then the run is cancelled (running the rest of
  the compensations too).

Timeouts are enforced lazily on any `zuke resume`/`resume --check`, so a single
cron that sweeps suspended runs also enforces every deadline.

### Abandoned runs — reaping

A run that ends cleanly settles itself, and a run that suspends is picked up by
the sweep above. A run whose process was **killed** does neither: it stays
`running`, and a resume only ever acts on `suspended` runs. Anything that run
recorded as owed — a [crash-durable effect](./run-context.md) above all — would
wait forever.

`zuke resume --check` now looks at `running` runs first, before it sweeps the
suspended ones:

- **Is anyone still there?** — asked first, always. The run's
  [lease](./locks.md#the-runs-own-lease) answers it: a live process keeps
  renewing, so a lease that can be acquired means its holder is gone; one that
  cannot means the run is merely slow, and slow is left alone. A live run is
  never settled or moved, deadline or no deadline, because doing so would run
  its compensations beside the work they undo.
- **Nobody there** → the run goes back to `suspended`, with a `reap` event on
  its audit trail saying why. The same sweep then resumes it, so an abandoned
  run is recovered in one pass rather than waiting another interval for nothing
  but a state change.
- **And if the old holder was not dead after all** — merely paused long enough
  for its lease to lapse — it finds out at its next renewal and **stops**. It
  does not cancel itself: no compensation runs and the record is left alone,
  because the run belongs to whoever holds the claim now. Unwinding at that
  point would roll back the very work the new holder is building on. See
  [losing the lease](./locks.md#the-runs-own-lease).
- **Nobody there, and past its `deadline()`** → the run is settled **`failed`**,
  compensations and all. It did not stop because anyone asked; it ran out of
  time, and anything waiting on it needs an answer rather than silence.
- **Only this build's runs** — see [Whose run is it?](#whose-run-is-it) below. A
  state store is commonly shared, and a listing has no build filter, so every
  recovery path first asks whether the run is this build's at all.

A run left `cancelling` by a settlement whose own process died is finished too,
in whichever terminal that settlement was heading for — recorded on the run,
because the process that finishes it is not the one that began it.

### Whose run is it?

A shared state store means a sweep sees every build's runs. That matters more
than it sounds: recovery does not merely _read_ a foreign run. A reap hands it
back to `suspended`, a resume then runs **this** build's target bodies against
that record, and a settlement runs this build's compensations.

The dangerous case is not two unrelated builds — it is one `build.ts` templated
across a dozen services. Same class name, same target names, same graph, and
only the bodies differ. Every shape-based check passes.

So a run records an **origin**, resolved once when it is created:

| Source              | When                                                       |
| ------------------- | ---------------------------------------------------------- |
| `ZUKE_BUILD_ID`     | Whenever you set it — the explicit answer.                 |
| `GITHUB_REPOSITORY` | Otherwise, in GitHub Actions. Free, and distinct per repo. |
| _(none)_            | Neither set.                                               |

Every recovery path — `zuke resume`, `zuke resume --check`, `zuke cancel`, and
the reaping sweep — compares it, and touches a run only when the two origins
agree. A sweep **skips** a foreign run without counting it a failure, so a
cron's exit code stays meaningful; `zuke resume <id>` and `zuke cancel <id>`
**report** it, because you named one run by hand.

- **A missing origin never blocks anything.** A record written before the field
  existed has none, and a process outside CI that sets no `ZUKE_BUILD_ID`
  resolves none — either way the comparison abstains and the shape checks below
  decide, exactly as they did before. An origin that could strand a run would
  trade a rare wrong execution for a common failure to recover, and a run nobody
  recovers is the worse outcome: an effect it owed is never driven.
- **In containers, set it.** A Kubernetes CronJob has no `GITHUB_REPOSITORY`, so
  put `ZUKE_BUILD_ID` in the pod spec next to `ZUKE_STATE_URL`. Use the same
  value everywhere a given build runs — its own runs must recognise each other
  across machines.
- **Two builds in one repository share the repository default**, so it separates
  nothing between them. It does not need to: they are already separated by the
  build name and root-target checks below, and the origin only ever _narrows_
  what those permit — it can refuse a run, never claim one. Give each build its
  own `ZUKE_BUILD_ID` anyway if you want them told apart by origin too.

Two shape checks back it up, and still apply on their own when no origin is
recorded:

- The record's **build name and root target** must both be this build's, or the
  sweep leaves the run alone. Acting on another build's run would find none of
  its targets and settle it with its compensations silently skipped.
- Before _settling_ a run — irreversible, and it runs compensations — the
  **graph** has to agree as well. Handing a run back to `suspended` asks only
  the looser question, since that is reversible and a resume refuses a graph it
  does not recognise with an error naming the drift.

**Or namespace the store, and the question never arises.** Every path the HTTP
store builds hangs off the URL you give it, so pointing each build at its own
prefix on one shared service isolates them completely — no client-side check
involved:

```sh
ZUKE_STATE_URL=https://state.internal/svc-a   # service A's runs
ZUKE_STATE_URL=https://state.internal/svc-b   # service B's runs
```

That is stronger than comparing origins, because there is nothing to compare:
neither build can see the other's runs to begin with. It is the right answer
when you control the state service; the origin is what protects a genuinely
pooled store.

### `Build.deadline()`

A wall-clock budget for a whole run. It bounds **running**, not existing:

```ts
class Ci extends Build {
  override deadline() {
    return "45m";
  }
}
```

A run parked at a `.waitsFor(...)` gate is not spending it: the deadline is
pushed forward on resume by however long the run was parked, so a build with a
72-hour approval gate and a 45-minute deadline still has its 45 minutes of
running time when the approval finally arrives. The gate's own `.timeout()` is
what bounds the waiting.

A live run is never settled for time, either — the sweep asks whether anyone is
still working on the run before it looks at the deadline, and leaves it alone if
someone is. That costs nothing the deadline was for: a process that hangs stops
renewing its lease, and a run killed and abandoned repeatedly has no holder at
all. What it rules out is settling a run underneath a process that is still
working on it.

What it is really for is the run that stops making progress without failing: a
process that hangs, or one killed so hard that its work is picked up and
abandoned repeatedly. Without a deadline such a run has no end state at all;
with one it reaches a terminal status, which is what anything downstream is
waiting for.

## State is the only thing that crosses the boundary

A resume is a **fresh process**: the in-memory world of the suspending run is
gone. Anything a later target needs must be in the durable record — `ctx.state`
(per-target metadata) and `ctx.signals` (delivered payloads). This is the mental
model to build around: persist what matters, read it back on the other side.

See [Durable run state](./state.md) for the record shape and `ctx.state`.

## Cancellation & compensation — `.onCancel()`

Cancelling a run should be **safe and complete**: work that already happened is
undone, locks are released, and the record ends `cancelled`. Zuke does this with
**compensation targets** — the inverse of a target, declared with `.onCancel()`.

```ts
class CD extends Build {
  deploy = target()
    .executes((ctx) => ctx.state.set({ slot: "sit-7" })) // record what it did
    .onCancel(() => this.rollback); // …and how to undo it
  rollback = target().executes((ctx) => tearDown(ctx.state.get().slot));

  gate = target().dependsOn(this.deploy)
    .waitsFor((s) => s.on(externalSignal("approved")));
  promote = target().dependsOn(this.gate).executes(() => {});
}
```

Cancel it three ways — all run the same walk:

```bash
zuke cancel <run-id>     # cancel a persisted run (any process)
# Ctrl-C / SIGTERM       # cancel the run in this process
# MCP cancel_run tool    # cancel over MCP (gated like a run tool)
```

What a cancellation does:

- **A compensation runs iff its target succeeded.** A target that never ran, was
  skipped, or failed has nothing to undo. Compensations run in **reverse order**
  of the targets that succeeded, so later work is unwound before the work it was
  built on.
- **…unless the record is [degraded](./state.md#degraded-records).** A record
  that lost a state write cannot be read as an account of what ran: a target
  that really did deploy may still be recorded `pending` or `running`. Cancel
  then compensates every target whose success it cannot rule out (anything not
  recorded `failed` or `skipped`) and names that reason in its output — a
  rollback that runs for work which never happened is a no-op for an idempotent
  compensation, while skipping one for work that did happen leaves the side
  effect behind.
- **Each compensation reads its target's persisted state.** The compensation
  body gets a normal `ctx` whose `ctx.state` exposes **the original target's**
  metadata — the `deploy` above rolls back from exactly the `slot` it recorded.
  So persist what a rollback needs in `ctx.state` at the time you do the work.

  The precise rule, because a rollback is a bad place to be surprised:
  **`ctx.state` is seeded with the meta of the target the compensation step is
  _for_** — and which target that is depends on how the step was created.

  With `.onCancel(...)`, the step is for the target being undone. So
  `ctx.target` names the **compensation** (`rollback`) while `ctx.state` holds
  **`deploy`'s** meta: deliberately two different targets.

  With a timed-out wait's `.onTimeout(() => this.cleanup)`, the named target
  compensates **itself** — the step is for `cleanup`, so `ctx.state` is
  `cleanup`'s **own** meta. If `cleanup` never ran forward in the run, that is
  `{}`. A body written for the `.onCancel` shape, reaching for the deployed
  target's slot, finds nothing there.

  One invariant spans both: **`ctx.stateOf(ctx.target)` is the same handle as
  `ctx.state`, and every other name reads empty.** So under `.onCancel`,
  `ctx.stateOf("deploy")` — asking for the compensated target by name — is empty
  even though `ctx.state` is holding exactly that target's meta. A compensation
  runs off the durable graph rather than inside the run: reach for `ctx.state`,
  not for `stateOf`.

  Writes merge into that seeded meta and stay **in memory** — the run is ending,
  so nothing a compensation records is persisted, on either cancel path. What
  does still work is `ctx.outcomeOf(...)`, which reads the durable record, so a
  rollback can ask what actually happened to the run it is undoing; a target
  that never ran reads `undefined`. `ctx.plan()` is the whole run's plan, so a
  compensation appears in it exactly when it is also a target in the graph.
- **A live run stops.** Cancelling a run another process is executing flips it
  to `cancelling`; the owner notices within one
  [status poll](./run-context.md#cancellation) of its own record (sooner if it
  writes state first), and aborts — its in-flight `$` commands, and what they
  started, get SIGTERM through the ambient signal; a `catch` in the body that
  cleans up runs there, and the run's locks are released once the bodies have
  stopped. `zuke cancel` and `cancel_run` say so when they leave that work to
  the owner. (A body that ignores its `ctx.signal` runs to completion, so pass
  `ctx.signal` to long shell commands.)
- **Cleanup is maximal.** A compensation that throws is recorded but does
  **not** stop the walk — every other compensation still runs. The failures are
  reported and land in the run's audit trail.
- **It is idempotent.** Cancelling an already-finished (or already-cancelled)
  run is a friendly no-op — safe to run from a retrying operator or a double
  Ctrl-C.

The compensation is a **thunk** (`() => this.rollback`) so it can reference a
target declared _below_ the one it cleans up (class fields initialise
top-to-bottom, exactly like `waitsFor`'s `onTimeout`). The whole cancellation is
recorded as a `cancel` event in the run's [audit trail](./state.md), attributed
to whoever cancelled it, so `zuke runs show <id>` shows what was unwound.

Cancellation needs a state store, so a build that uses `.onCancel()` turns on
the `.zuke/runs` filesystem store by default (like `.lock()` and `.waitsFor()`).

An `.onCancel()` on a [`.forEach()`](#fan-out-over-a-list--foreach)
**sub-target** runs too. Cancel re-materialises the fan-out, matches each item's
sub-targets by name against the record, and runs the compensation of every item
that had **succeeded — or was still in-flight when the cancel landed** (a
mid-deploy item has partial work to undo). Items unwind before the parent's own
compensation, in reverse order; a throwing item compensation is recorded and the
walk continues, exactly as for an ordinary target. Each item's cleanup reads
that item's own persisted state (`ctx.state`), and lands its own `compensate`
entry in the [audit trail](./state.md) (naming the runtime sub-target, e.g.
`deployBatch[repo-a].deploy`) alongside the summary.

Nested fan-out works too: a `.forEach()` stage that is itself a `.forEach()` has
its inner items' `.onCancel()` run, matched by the same nested
`parent[item].stage[inner].stage` names.

> **Caveat:** for per-item compensation to find its items, the `.forEach()` item
> list must be **deterministic** — cancel re-evaluates it (from the record's
> parameters) and matches by the same `parent[item].stage` names. A
> non-deterministic list leaves a recorded item with no re-materialised twin;
> its compensation is reported as skipped, never a crash.

> **In-flight items and out-of-process cancel.** An out-of-process `zuke cancel`
> compensates an item that was still **running** from the run record's snapshot.
> The owning process re-reads its record on the
> [status poll](./run-context.md#cancellation), so a live body's `$` commands
> are aborted within one interval of the cancel, and its compensation can
> overlap the body's tail for up to that long. A `ctx.state.set(...)` checkpoint
> notices the cancel at once and narrows the window further; an in-process
> cancel (Ctrl-C) has no window at all, since bodies are aborted and settled
> before the walk runs.

### A failure that rolls back — `.onFailure()`

By default a failed target fails the run and undoes nothing: the targets that
succeeded before it stay done. When a failure means "this change is bad, take it
back" — a health check after a deploy, a canary analysis — declare it with
`.onFailure(...)` and the failure **cancels** the run instead, through the same
compensation walk as `zuke cancel`:

```ts
class CD extends Build {
  deploy = target()
    .executes((ctx) => ctx.state.set({ revision: "api-00042" }))
    .onCancel(() => this.rollback);
  verify = target()
    .dependsOn(this.deploy)
    .executes(() => checkHealth())
    .onFailure(() => "cancel-run"); // a failed check rolls the deploy back
  rollback = target().executes((ctx) => undo(ctx.state.get().revision));
}
```

The disposition is a thunk, like `onTimeout`'s, returning one of:

- **`"fail"`** (the default) — the run fails; nothing is undone.
- **`"cancel-run"`** — the run is cancelled: every succeeded target's
  compensation runs in reverse order, and the record settles `cancelled`.
- **a sibling target** (`.onFailure(() => this.diagnose)`) — that target runs
  first as a compensation, then the run is cancelled. Its `ctx.state` holds
  **the failed target's** meta, as under `.onCancel` — so a diagnose or cleanup
  step reads what the failing target recorded before it threw.

The named target is an **extra** step before the walk, not a replacement for it:
every succeeded target's own `.onCancel` still runs afterwards. So do not name a
predecessor's rollback here — it would run twice, the first time with the failed
target's state instead of the predecessor's. Use `"cancel-run"` for that; name a
target only for cleanup **of the failed target itself**, which the walk never
reaches.

That is the other half of the contract: **the failed target is not
compensated.** The walk undoes targets that _succeeded_, and a target that
failed partway through may have left partial work behind. Its own `.onCancel`
does not run. If its failure can leave something to clean up, put that cleanup
in the named target and record what it needs in `ctx.state` before the failure.
The same goes for a fan-out: the parent's `.onFailure` rolls back the items that
succeeded, not the one that failed, and a named target there reads the parent's
meta, not the failed item's.

What it guarantees:

- **One rollback path.** An operator's cancel, a timed-out gate and a failed
  check all end in the same compensations, so there is no second rollback to
  drift from the first.
- **The final failure only.** `.retry(...)` and `.recoverWith(...)` run first;
  the disposition applies once they are exhausted.
- **The reason is kept.** The run's result carries the target's error alongside
  `cancelled: true`, and the failed target's row in the record keeps its
  message, so `zuke runs show <id>` says both that the run was rolled back and
  why. The process exits non-zero.
- **In-flight siblings stop**, as on any cancellation, and a target that fails
  _because_ the run was already being cancelled is a symptom, not a second
  reason: it neither re-cancels nor becomes the run's error.
- **It works across a resume.** A check that fails after `zuke resume` rolls
  back targets an earlier process ran, from the state they recorded.
- **A dry run never cancels.** It has no record, so there is nothing to undo.
- **The audit trail names the cause.** The run's `cancel` event reads `…;
  cancelled because verify failed`, so it is never mistaken for an operator's
  cancel.
- **Every failure counts.** A `LockConflictError`, an `onlyWhen` or `cacheKey`
  that throws, and a failed validation are all the target failing. On a
  cancelling target, losing a lock race therefore rolls back what ran before it.
  Declare `.onFailure` on the check itself, not on a target that takes a
  contended lock.
- **The named compensation runs in this process only.** If another process owns
  the rollback (a `zuke cancel` that got there first, a sweep), it walks the
  succeeded targets but cannot know about the named step. The run says so in its
  output rather than claiming the step ran.

The disposition is evaluated **once, before anything runs**, and a bad one
refuses the run with a message naming the target: a thunk that throws, one that
returns something other than `"fail"`, `"cancel-run"` or a target declared on
the build, one that names its own target, and a cancelling disposition on a
target that is also `.proceedAfterFailure()`, which asks for the opposite.

Like `.onCancel()`, it needs a state store and turns the `.zuke/runs` store on
by default; with state explicitly disabled, a cancelling `.onFailure` is refused
before anything runs. It cannot be declared on a `.forEach()` **stage**, which
is not part of the run's plan — put it on the fan-out target, which fails when
any item does.

## Fan-out over a list — `.forEach()`

`.forEach()` runs the **same pipeline over a runtime list** — deploy N repos,
migrate N tenants — with per-item failure isolation and bounded concurrency,
without hand-writing a target per item.

```ts
class CD extends Build {
  repos = parameter("services to deploy").required().array();

  deployBatch = target().forEach(
    () => this.repos.value, // items: a thunk, read when the target runs
    (repo) => ({ // factory: an ordered pipeline of sub-targets per item
      checks: target().executes(() => checkDeployable(repo)),
      fork: target().executes(() => forkImage(repo)),
      deploy: target().executes((ctx) => applyToSit(repo, ctx)),
    }),
    (s) => s.concurrency(3).continueOnItemFailure(),
  );
}
```

- **`items`** is a thunk, evaluated when the target runs, so it can read
  `this.<param>.value` (parameters resolve first). Its element type is inferred
  and flows into the factory.
- **`factory`** returns an ordered record of sub-targets for one item. Each
  stage implicitly depends on the one declared before it, so an item's stages
  run **in order** (`checks` → `fork` → `deploy`). Each is a full target — it
  can use `ctx`, `ctx.state`, `.timeout()`, `.retry()`, and the rest.
- **Execution is the pipeline model:** items run **concurrently** (up to
  `concurrency`, default the CPU count), each item's stages **sequentially**.
  There is no barrier between items — a fast item finishes while a slow one is
  still on its first stage.
- **`continueOnItemFailure()`** isolates a failure: one item's failed stage
  skips that item's later stages but lets the other items finish. Without it,
  the first failure stops the batch. Either way, the fan-out target **fails if
  any item failed** (unless you also mark it `.proceedAfterFailure()`).

Sub-targets are materialised at run time, named `deployBatch[<item>].<stage>`,
and are **first-class**: each gets its own row in the summary and its own entry
in the [run record](./state.md) (so `zuke runs show` reports per-item verdicts).
The item key is a scalar item's own value (else its index), so it becomes part
of the target name in output and the record — **fan out over non-secret
identifiers** (repo names, tenant ids), never over `.secret()` values, which are
meant for parameters (they are excluded from the record) rather than as loop
keys. Static views — `zuke --list`, `zuke graph` — show only the one fan-out
node (annotated `[fan-out]`), since the sub-targets exist only while the build
runs.

Runtime lists pair naturally with [array parameters](./parameters.md#lists):
`.options("api", "web").array()` validates each element, and `.number().array()`
yields a `number[]` — so the batch's inputs are typed and checked before it
runs.

Because the sub-targets exist only at run time, they can't be referenced by the
soft-ordering seams: `orderWith`/`extraEdges` (see
[Authoring → `Build`](./authoring.md#build)) see only class-field targets, so
**per-item ordering across a fan-out is not expressible**. When items must run
in a dependency order, split them into ordered **waves** — one `.forEach()` per
wave — and chain the waves with `.dependsOn`.
