# Cross-run locks

A **lock** lets a target claim an exclusive resource across runs and processes —
"only one deploy of repo X at a time", "one migration at a time". It builds on
[durable run state](./state.md): the lock lives in the same store, so it holds
across separate `zuke` invocations, separate machines (with the HTTP backend),
and process restarts.

```ts
import { Build, target } from "@zuke/core";

class CD extends Build {
  repo = parameter("service to deploy");

  promote = target()
    .lock((s) =>
      s.lockKey("deploy", this.repo.value)
        .withTtl("4h")
        .onConflict((holder) =>
          `${this.repo.value} is being deployed by ${holder.actor} ` +
          `(run ${holder.runId}, since ${holder.since}). Wait, then retry.`
        )
    )
    .executes(async (ctx) => {/* … */});
}
```

`.lock()` takes a **settings lambda** (the same style as the tool wrappers): `s`
collects the key, TTL, and conflict message fluently. The lambda runs after
parameters resolve, so the key can read `this.<param>.value`.

## Semantics

- **Exclusive.** While a run holds the lock for a `key`, any other run that
  tries to acquire the same key **fails** with a `LockConflictError` — unless it
  asks to wait (below). The error's message is the rendered guidance and its
  `holder` carries the structured identity (`actor`, `runId`, `since`,
  `runUrl?`).
- **The key** is set with `s.lockKey(...parts)` (sanitised and joined, safe as a
  filename and URL segment) or `s.key(literal)`. Because the whole settings
  lambda runs after parameters resolve, a key built from `this.repo.value` sees
  the final value.
- **TTL.** `s.withTtl(...)` (a duration like `"4h"`, `"30m"`, or milliseconds)
  bounds how long the lock survives **if the holder disappears**. A live holder
  renews it automatically at half the TTL while its body runs, so a long deploy
  under a short TTL never loses its lock. If the holding process is `kill -9`'d,
  the renewals stop and the lock becomes free once the TTL passes — no manual
  cleanup, no wedged pipeline.
- **Release.** The lock is released when the target settles — **success,
  failure, or cancellation** — in a `finally`, so the common path never relies
  on the TTL. The TTL is only the backstop for a killed process.

## Holding a lock for the whole run

A target's lock is released when that target settles, which is right for "one
deploy step at a time" and wrong for "one **rollout** at a time": a rollout that
stages, parks for an hour at an approval gate and then promotes would free the
lock the moment staging ends. `s.holdForRun()` keeps it for the rest of the run:

```ts
stage = target()
  .lock((s) =>
    s.lockKey("deploy", this.service.value)
      .withTtl("24h") // how long a PARKED run keeps it with nobody touching it
      .holdForRun()
  )
  .executes(async (ctx) => {/* … */});
```

- **Held until the run settles.** It is released when the run ends — succeeded,
  failed or cancelled — not when its target does, and it stays held while the
  run is parked at a `.waitsFor(...)` gate. Any later target in the same run
  declaring the same key — run-held or target-scoped, one after another or in
  parallel — reuses it rather than conflicting with the run itself.
- **Taken where any lock is taken:** just before the target's body. A target the
  incremental cache skips, a `.waitsFor` gate and a `.forEach` fan-out take no
  lock, so put `holdForRun()` on a step that always runs — the first deploy
  step.
- **Recorded on the run.** The key and the store's ownership token go into the
  run record's `locks` field, so the lock outlives the process that took it.
  Whatever settles the run gives it back: the executor, `zuke cancel` of a
  parked run, a timed-out wait, and the reaping sweep. A release that fails
  leaves the lock to lapse at its TTL.
- **A cancel never frees it beside a running body.** `zuke cancel` of a run that
  a process is still working on settles the record, but leaves the lock with
  that process: it learns of the cancel within one
  [status poll](./run-context.md#cancellation) of its own record, and releases
  the lock once its body has stopped. If that process is dead, the TTL frees it.
  Meanwhile a run that asks for the lock is told its holder has been settled
  (cancelling, cancelled or failed) and is stopping, and to retry shortly, in
  place of the target's `onConflict` advice, which was written for a live
  holder.
- **The TTL, for a parked run.** While a process works on the run it heartbeats
  the lock as any lock is. When the run parks, the lock is renewed for a full
  TTL and then nothing touches it, so `withTtl` is how long a parked run keeps
  the lock **with no process alive**. Every `zuke resume --check` that re-parks
  the run renews it again, so a cron sweeping parked runs keeps it held
  indefinitely; without one, set the TTL to at least the gate's timeout.
- **A resume re-claims it first.** Before a resumed run goes back to `running`
  it renews each lock with its recorded token. One that lapsed but is still free
  is taken again under a new token. One that lapsed and **went to another run**
  means the run no longer has the exclusivity it was promised, so the resume
  refuses with a `LockConflictError` naming the new holder and leaves the run
  suspended, for you to resume once that run finishes or to cancel.
- **The token is never shown.** It proves ownership of the lock to the store, so
  `zuke runs show` (text and `--json`) and the MCP `show_run` tool mask it, as a
  lock listing never includes it. The record in the store itself carries it:
  guard the store as you would anything that can release a lock.
- **Requires a state store,** like any lock, and fails the target rather than
  hold a lock the run record could not carry.

## Waiting instead of failing

Failing fast is right for a resource where a second run is a mistake worth
reporting. It is the wrong answer for a resource a developer wants to _use_ —
one dev environment, one database, one port — where the useful behaviour is to
keep asking until the resource frees, instead of making the developer run the
command again.

```ts
devStack = target()
  .lock((s) =>
    s.lockKey("dev-env")
      .withTtl("4h")
      .waitUpTo("30m") // queue instead of failing
      .pollEvery("5s")
  ) // how often to retry; 5s is the default
  .executes(async (ctx) => {/* … */});
```

- `s.waitUpTo(duration)` retries until the lock frees, and raises
  `LockConflictError` only once the wait is spent. Its message says how long it
  waited, so a timeout is not mistaken for a lock that was never retried.
- `s.pollEvery(duration)` paces the retries (default `"5s"`). Nothing hands the
  lock over: a waiter takes it on its next retry, so it starts up to one poll
  interval after the holder released it, and only if no one else took it first.
- While waiting, the run prints who holds the lock and since when, once per
  holder rather than once per retry.
- A cancelled run stops waiting immediately; a 30-minute wait never outlives the
  run it belongs to.
- Omitting `waitUpTo` keeps the fail-fast behaviour exactly as it was.

**There is no queue.** "Waiting" is a retry loop, not a place in a line: each
waiter races every other waiter — and every fresh run — for the lock the moment
it frees. A run that has waited twenty minutes has no claim over one that
arrived a second ago, and can lose the race repeatedly when contention is heavy.
Arrival order would need the store itself to hand out places, which is not
something a waiting client can arrange for itself.

## Conflicts

The loser of a conflict gets actionable guidance, on every surface:

- **CLI:** the run exits non-zero and the failure footer prints the guidance.
- **Programmatic / MCP (later):** the thrown `LockConflictError` carries
  `holder`, so a caller can relay who holds it and for how long.
- **Run record:** the target is recorded `failed` with the guidance as its
  error.

Provide `s.onConflict(holder => …)` to phrase the guidance for your domain; omit
it for a sensible default that names the holder and its run.

## Seeing what is held

A lock's holder is visible to the run that loses a race for it. To ask without
contending — the usual case when a shared resource looks stuck — list them:

```ts
import { listStoreLocks } from "@zuke/core";

for (const { key, holder, expiresAt } of await listStoreLocks(store)) {
  console.log(
    `${key}: ${holder.actor} (run ${holder.runId}) since ${holder.since}`,
  );
}
```

Only live locks are listed: an expired record is free, and the next acquirer
takes it over. `expiresAt` answers the follow-up question — when it frees itself
if the holder never comes back — and the acquisition token is never included,
since a listing is read-only.

The filesystem backend lists locks; an HTTP backend does when the server
implements `GET /locks` (see [the contract](./state-api.md)). A backend that
cannot enumerate fails the call with a message saying so, rather than reporting
an empty listing that would read as "nobody holds anything".

## Requires a state store

A lock needs somewhere durable to live, so a build that uses `.lock()` turns on
the [filesystem state store](./state.md) (`.zuke/runs`) **by default** — no
`--state` needed. Point it at the [HTTP backend](./state-api.md) (via
`ZUKE_STATE_URL` or `stateStore()`) to share locks across machines; the server
is authoritative for expiry, which side-steps client clock skew. A build that
declares `.lock()` with state explicitly disabled fails with a friendly error.

A lock is only as exclusive as the store's access control: anyone who can write
the store can release or take over a lock, and can write the run records a
resume acts on — the power to run the build with chosen non-secret parameters
and satisfied approval gates. On a shared HTTP service, scope each bearer token
to one build's URL prefix
([state.md](./state.md#httpstatestore--hosted-service-for-production)).

## Concurrency guarantee

Acquisition is atomic. Two runs racing for the same free key → **exactly one**
acquires; the other gets the conflict. An expired lock is taken over atomically.
The filesystem backend is single-host (an `O_EXCL` marker serialises
acquisition); the HTTP backend uses the same optimistic model across hosts.

## The run's own lease

Separately from any lock a target declares, a run with a
[state store](./state.md) holds a **lease** on itself for as long as it is
running: `zuke-run-<run-id>`, taken before the record is written `running` and
released when the run settles. It is renewed by a background heartbeat at half
its 60-second TTL.

Its whole job is to make "slow" and "dead" different things. A run record cannot
tell them apart on its own — a process mid-step and a process that was
`SIGKILL`ed both leave a record that says `running` and stops changing. The
lease answers it: a live holder keeps renewing, so a claim that has lapsed means
the holder is gone and the run can be taken over.

- **Ordering matters.** The lease is taken _before_ the record says `running`,
  and on a resume before the record leaves `suspended` — so a `running` record
  always has a live holder. Acquiring afterwards would leave a window in which a
  perfectly healthy run looked abandoned.
- **A resume refuses a run whose holder has not let go.** Two processes working
  one run is worse than a delayed resume, so the claim is checked before the
  compare-and-swap and a resumer that cannot take it stops.
- **Losing it stops the run — it does not cancel it.** If a renewal is refused —
  the claim is demonstrably somebody else's now — the run stops rather than
  carrying on beside whoever took it over. Stopping is _all_ it does: it does
  **not** run the compensations, and it does **not** settle the record. Both
  belong to the new holder now, and unwinding work that holder is already
  building on would be the very "two processes on one run" the lease exists to
  prevent. Per-target progress already queued is dropped rather than flushed —
  the writer stops writing the moment the claim is lost, so nothing it had left
  to say lands on the new holder's record — nothing new is started, and the
  process reports that the run was taken over. A claim lost _during_ a
  cancellation's rollback stops that walk where it stands, for the same reason:
  the remaining compensations belong to whoever holds the run now.
- **A refused renewal is loss; a failed one is not.** A store answers "no" when
  the claim has changed hands, but it _throws_ for a filesystem mutex it could
  not take in time, or an HTTP 503, or a DNS blip. None of those say who holds
  the lease, so they are retried on the next tick rather than aborting a healthy
  build over a bad second.
- **The heartbeat never keeps a process alive** — and, like any timer, it does
  not fire while the event loop is blocked in synchronous work. A run that
  blocks for longer than the TTL can therefore have its lease lapse and be taken
  over; losing the claim then stops it, so the outcome is a stopped run rather
  than two writers.
- **Whoever takes the claim gives it back.** A resume releases the lease it took
  on every path out, including one where the run fails — a claim held by nobody
  would make a run that has demonstrably stopped look like one still being
  worked on. A run that took its own lease releases it when it settles, and
  **cancellation is settling**: a Ctrl-C'd run hands the claim back as soon as
  its record is terminal, rather than holding it for the rest of the TTL. The
  two exceptions are a lease that was _lost_ (not ours to give back) and a
  process that breaks before it can release, where the claim lapses at its TTL
  instead.
- **A crashed holder's claim lapses at the TTL.** Nothing polls for it: expiry
  is evaluated by the store the next time somebody tries to acquire — and until
  somebody does, a lapsed claim is still its holder's: a renewal extends it
  whatever its expiry says. So "expired" is not "abandoned", and nothing may
  delete a lock record on expiry alone. `runs prune` deliberately leaves them
  behind for that reason; clearing one belongs to whoever can _prove_ the holder
  is gone, which a sweep does by acquiring it.
- **A run that cannot take its lease does not start.** Acquiring is retried past
  a store having a bad moment, but a store that never answers fails the run with
  a named error rather than running unclaimed — a `running` record with no
  holder is exactly what a sweep reads as abandoned, so running without one
  would leave a healthy build looking dead for its whole duration.
