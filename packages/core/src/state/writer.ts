// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * {@link RunStateWriter} — the executor's live view of a run's {@link RunRecord},
 * persisting each transition to a {@link StateStore}.
 *
 * Writes are serialised through an internal promise chain, so concurrent
 * targets never race each other's compare-and-swap; a conflict from *another*
 * process is handled by re-reading and re-applying. Every write is best-effort:
 * a store hiccup is reported through `warn` but never crashes the build — the
 * build's real work outweighs its bookkeeping. A dropped write whose mutation is
 * **permanently lost** marks the record {@link RunRecord.degraded}, so a later
 * resume can refuse to trust progress the record never captured; a drop that
 * leaves the mutation in memory for a later write to carry only warns. Every
 * value written through
 * {@link "../target.ts".TargetStateHandle} is passed through the run's
 * {@link Redactor} first, so a secret that slips into `ctx.state` is masked
 * before it is persisted.
 *
 * @module
 */

import type { TargetStatus } from "../build.ts";
import type { JsonValue, TargetStateHandle } from "../target.ts";
import type { Redactor } from "../redact.ts";
import type { StateStore } from "./store.ts";
import type {
  RunEvent,
  RunLock,
  RunRecord,
  RunStatus,
  SignalRecord,
  TargetRunState,
  WaitState,
} from "./types.ts";
import type { SummaryEntry } from "../summary_note.ts";
import { recordStatusOf } from "./record.ts";
import { settleTargetRow, settleUnreachedTargets } from "./settle.ts";
import { acquireCancelLock, type CancelLock } from "./cancel_lock.ts";
import { messageOf } from "../internal.ts";

/** How many times a conflicting write is re-read and retried before giving up. */
const MAX_RETRIES = 5;

/**
 * An effect write was refused because the run is no longer `running` — another
 * process settled it while this one was still working.
 *
 * Its own type because the caller has to tell it apart from a store being
 * unreachable: this one means "stop, someone else owns the outcome now", and
 * retrying it would be the bug.
 */
export class RunNotActiveError extends Error {
  /** The error name. */
  override name = "RunNotActiveError";
  /** The run that is no longer running. */
  readonly runId: string;
  /** The status it is in now. */
  readonly status: RunStatus;
  /** Build the error from the run and the status that refused the write. */
  constructor(runId: string, status: RunStatus) {
    super(
      `run "${runId}" is ${status}, not running — refusing to record an ` +
        `effect on it. Another process has settled this run, and its outcome ` +
        `is that process's to report.`,
    );
    this.runId = runId;
    this.status = status;
  }
}

/**
 * Whether `status` means some other process has taken this run's outcome.
 *
 * Everything except the two states a run is in while *this* process is working
 * on it. A settlement from outside — an operator cancelling, a sweep failing an
 * abandoned or expired run — must never be reverted by the process it settled,
 * and `succeeded` is in the set for the same reason from the other direction: if
 * the record already says the run ended, this process is not the one deciding
 * how.
 */
function isSettledElsewhere(status: RunStatus): boolean {
  return status !== "running" && status !== "suspended";
}

/** Ensure a target's entry exists in the record, seeding it `pending`. */
function ensureTarget(record: RunRecord, name: string): TargetRunState {
  const existing = record.targets[name];
  if (existing !== undefined) return existing;
  const seeded: TargetRunState = { status: "pending", meta: {} };
  record.targets[name] = seeded;
  return seeded;
}

/** Recursively mask any secret string within a JSON value. */
function redactJson(value: JsonValue, redactor: Redactor): JsonValue {
  if (typeof value === "string") return redactor.redact(value);
  if (Array.isArray(value)) return value.map((v) => redactJson(v, redactor));
  if (value !== null && typeof value === "object") {
    const out: Record<string, JsonValue> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] = redactJson(v, redactor);
    }
    return out;
  }
  return value;
}

/** Keeps a run's {@link RunRecord} in sync with a {@link StateStore}. */
export class RunStateWriter {
  readonly #store: StateStore;
  readonly #now: () => string;
  readonly #redactor: Redactor;
  readonly #warn?: (message: string) => void;
  /** Fired when a CAS re-read finds the run cancelling/cancelled by another process. */
  readonly #onExternalCancel?: () => void;
  #record: RunRecord;
  #version: string | null;
  /**
   * Latched once a conflicting re-read shows another process settled this run.
   *
   * A latch rather than a check, because the guard that notices only runs on a
   * *conflict*: once this writer has re-synced to the settled record, its later
   * writes land unchallenged and would happily set a status of their own. The
   * flag is what stops a run this process merely finished from reporting
   * `succeeded` over the terminal a sweep already wrote.
   */
  #settledElsewhere = false;
  /**
   * Latched by {@link disown} once this process stops owning the run. Checked
   * when a queued mutation actually runs, not when it is queued, so writes
   * already sitting on the chain are neutralised too.
   */
  #disowned = false;
  /**
   * Whether a write has been dropped-but-retained since the last one that
   * landed — a mutation living only in {@link "#record"}, waiting for a later
   * write to carry it to the store.
   *
   * Tracked because the conflict path replaces that record wholesale, which
   * takes any such mutation with it. Knowing one was pending is what turns a
   * silent loss into a reported one.
   */
  #retainedPending = false;
  #chain: Promise<unknown> = Promise.resolve();

  private constructor(
    store: StateStore,
    record: RunRecord,
    version: string | null,
    now: () => string,
    redactor: Redactor,
    warn?: (message: string) => void,
    onExternalCancel?: () => void,
  ) {
    this.#store = store;
    this.#record = record;
    this.#now = now;
    this.#redactor = redactor;
    this.#warn = warn;
    this.#onExternalCancel = onExternalCancel;
    this.#version = version;
  }

  /**
   * Create a writer and persist the initial record (status `running`, targets
   * `pending`). The create rides the same best-effort path as every other
   * write, so a store that is briefly unavailable is reported, not fatal.
   * `onExternalCancel` is invoked if a later write discovers the run has been
   * moved to `cancelling`/`cancelled` by another process (see {@link "#applyAndPersist"}).
   */
  static async open(
    store: StateStore,
    record: RunRecord,
    now: () => string,
    redactor: Redactor,
    warn?: (message: string) => void,
    onExternalCancel?: () => void,
  ): Promise<RunStateWriter> {
    // version null → the first write is a create.
    const writer = new RunStateWriter(
      store,
      record,
      null,
      now,
      redactor,
      warn,
      onExternalCancel,
    );
    await writer.#update(() => {});
    return writer;
  }

  /**
   * Wrap an **existing** record at its current `version` without writing — for
   * resuming a run whose transition to `running` already landed. Subsequent
   * transitions continue from that version.
   */
  static adopt(
    store: StateStore,
    record: RunRecord,
    version: string,
    now: () => string,
    redactor: Redactor,
    warn?: (message: string) => void,
    onExternalCancel?: () => void,
  ): RunStateWriter {
    return new RunStateWriter(
      store,
      record,
      version,
      now,
      redactor,
      warn,
      onExternalCancel,
    );
  }

  /** The current run id. */
  get runId(): string {
    return this.#record.id;
  }

  /** The live in-memory record — its per-target `meta` drives an in-process cancel walk. */
  snapshot(): RunRecord {
    return this.#record;
  }

  /** Await every write queued so far, so nothing is still persisting on return. */
  drain(): Promise<void> {
    return this.#chain.then(() => {});
  }

  /** Mark a target `running` and stamp its start time. */
  markTargetRunning(name: string): Promise<void> {
    const at = this.#now();
    return this.#updateVoid((record) => {
      const target = ensureTarget(record, name);
      target.status = "running";
      target.startedAt = at;
    });
  }

  /**
   * Record a target's terminal status (mapped from the executor's vocabulary),
   * with the notes it reported into its summary row, if any — each value
   * redacted like the error, since a wrapper may echo what its tool printed.
   */
  markTargetSettled(
    name: string,
    status: TargetStatus,
    error?: string,
    summary?: readonly SummaryEntry[],
  ): Promise<void> {
    const at = this.#now();
    const recorded = recordStatusOf(status);
    const message = error === undefined
      ? undefined
      : this.#redactor.redact(error);
    const notes = summary === undefined || summary.length === 0
      ? undefined
      : summary.map((e) => ({
        key: e.key,
        value: this.#redactor.redact(e.value),
      }));
    return this.#updateVoid((record) => {
      const target = ensureTarget(record, name);
      // Settling drops the target's `waitingFor` (e.g. a gate satisfied on
      // resume) — see `settleTargetRow`.
      settleTargetRow(target, recorded, at);
      if (message !== undefined) target.error = message;
      if (notes !== undefined) target.summary = notes;
    });
  }

  /**
   * Whether another process has taken this run's outcome, so this one's view of
   * how the run ended is no longer authoritative.
   */
  settledElsewhere(): boolean {
    return this.#settledElsewhere;
  }

  /**
   * Stop writing: this process no longer owns the run, so nothing it has left
   * to say about it may reach the store.
   *
   * Called when the run's lease is lost. Every write from that instant is a
   * no-op — including ones already queued, because the check runs when a
   * mutation is applied rather than when it is enqueued. Without it, the walk
   * that stops the run queues a `skipped` row for every target it never reached,
   * and those rows land on the record through the writer's compare-and-swap,
   * overwriting the progress the new holder is making right now.
   *
   * One-way: a run is never re-owned by the process that lost it.
   */
  disown(): void {
    this.#disowned = true;
  }

  /**
   * Re-read the run's record, and stop the run if another process has settled
   * it: a `zuke cancel` that moved it to `cancelling`, or a sweep that settled
   * it.
   *
   * A write discovers that on its own, through the compare-and-swap conflict.
   * But a body that runs for minutes writes nothing, so without this read the
   * process would only learn of a cancel when the body had finished. That is
   * too late for a canary that promotes at its end. The executor calls this on
   * a timer while the run is live (see `./status_watch.ts`).
   *
   * Read-only: the record is not adopted. The writes the stop causes, the walk
   * settling the targets it never reached, conflict and re-read as any write
   * does, and that path is the one that latches {@link settledElsewhere}.
   *
   * A store that cannot be read says nothing about the run, so it reports
   * `false` and the next tick tries again.
   *
   * @param stopped Aborts once the watch is stopped. A read that completes
   *   after that is not acted on: the run's targets have all stopped by then,
   *   and stopping the run would report an ending nothing recorded.
   * @returns whether the run was found settled elsewhere and stopped.
   */
  async checkSettledElsewhere(stopped?: AbortSignal): Promise<boolean> {
    if (this.#disowned || this.#record.status !== "running") return false;
    const status = await this.#readStoredStatus();
    // The run may have settled here while the read was in flight: this
    // process's own terminal write is not somebody else's.
    if (
      stopped?.aborted === true || this.#disowned ||
      this.#record.status !== "running"
    ) return false;
    if (status === undefined || !isSettledElsewhere(status)) return false;
    this.#onExternalCancel?.();
    return true;
  }

  /**
   * The status the store holds for this run, or `undefined` when the record
   * is gone or the store cannot be read: neither says anything about the run.
   */
  async #readStoredStatus(): Promise<RunStatus | undefined> {
    try {
      const fresh = await this.#store.getRun(this.#record.id);
      return fresh?.record.status;
    } catch {
      return undefined;
    }
  }

  /** Record the run's terminal status, unless another process already has. */
  markRunFinished(ok: boolean): Promise<void> {
    return this.#updateVoid((record) => {
      // Whoever settled this run owns how it ended. The per-target progress
      // recorded alongside is still worth keeping, so this is a no-op rather
      // than a refusal.
      if (this.#settledElsewhere) return;
      record.status = ok ? "succeeded" : "failed";
      // A settled run holds nothing; the executor releases the store's locks.
      delete record.locks;
    });
  }

  /**
   * Record a run-held lock this run has just taken, replacing any entry for the
   * same key.
   *
   * Strict, like {@link beginEffect}: it resolves only once the record carries
   * the lock, and throws otherwise. A lock the record does not know about can be
   * neither renewed by a resumed process nor released by whatever settles the
   * run, so the caller gives the lock back rather than hold it unrecorded.
   */
  recordRunLock(lock: RunLock): Promise<void> {
    return this.#updateStrict((record) => {
      const others = (record.locks ?? []).filter((l) => l.key !== lock.key);
      record.locks = [...others, lock];
    });
  }

  /** Record a target as waiting on an external event, with its pending wait. */
  markTargetWaiting(name: string, wait: WaitState): Promise<void> {
    return this.#updateVoid((record) => {
      // A run someone else has already settled has no gate left to park on.
      // Without this, the settled-elsewhere re-apply below would put `waiting`
      // back onto a terminal record — the one window where a `zuke cancel`
      // races a process that is parking a gate right then — and leave a row
      // that is `waiting` and `endedAt` at once.
      if (this.#settledElsewhere) return;
      const target = ensureTarget(record, name);
      target.status = "waiting";
      // Redact the trigger descriptor like every other stored string (errors,
      // audit args, meta): a secret routed into a signal name — e.g.
      // `externalSignal(this.token.value)` → `signal:<secret>` — must not be
      // persisted or exported (via @zuke/otel) or printed in the clear.
      target.waitingFor = {
        ...wait,
        trigger: this.#redactor.redact(wait.trigger),
      };
    });
  }

  /** Record the run as suspended, unless another process already settled it. */
  markRunSuspended(): Promise<void> {
    return this.#updateVoid((record) => {
      if (this.#settledElsewhere) return;
      record.status = "suspended";
    });
  }

  /** Record the run as `cancelling` — asked to stop; compensations are running. */
  markRunCancelling(): Promise<void> {
    return this.#updateVoid((record) => {
      // Like the other run-level writes: a run another process has already
      // settled — a `zuke cancel` that finished first, a sweep — keeps the
      // status it wrote. Overwriting a terminal `cancelled` with `cancelling`
      // would strand the run in a state nothing finishes.
      if (this.#settledElsewhere) return;
      record.status = "cancelling";
    });
  }

  /** Record the run as `cancelled` — the terminal state after compensations. */
  markRunCancelled(): Promise<void> {
    const at = this.#now();
    return this.#updateVoid((record) => {
      record.status = "cancelled";
      delete record.locks;
      // The in-process half of the same sweep `finalizeCancelled` runs for an
      // out-of-process `zuke cancel`: a cancelled run has no live waiter, and
      // its compensation walk has already finished by the time this is called.
      settleUnreachedTargets(record, at);
    });
  }

  /**
   * Try to hold this run's per-run cancellation lock (see
   * {@link "./cancel_lock.ts".acquireCancelLock}) so the executor's in-process
   * compensation walk and an out-of-process `zuke cancel` cannot both drive it.
   * Returns the held lock, or `null` if another live canceller holds it.
   */
  acquireCancelLock(actor: string): Promise<CancelLock | null> {
    return acquireCancelLock(this.#store, this.#record.id, actor, this.#now);
  }

  /**
   * Append an {@link RunEvent} to the run's audit trail (the MCP tool-call log).
   * Its `args` values and `detail` are run through the redactor first, so a
   * secret that reached a tool argument is masked before it is persisted.
   */
  appendEvent(event: RunEvent): Promise<void> {
    const redacted = this.#redactEvent(event);
    // Appends survive being disowned. What {@link disown} exists to prevent is
    // this process *overwriting* the new holder's view — a stale target row
    // replacing real progress. An event is purely additive: it says "this
    // happened", and it stays true whoever owns the run now. Losing them is the
    // worse outcome, because the thing most worth recording at that moment is
    // the rollback this process had already performed before it stopped.
    return this.#updateVoid((record) => {
      record.events.push(redacted);
    }, { evenIfDisowned: true });
  }

  /** Copy a {@link RunEvent} with its `args` values and `detail` redacted. */
  #redactEvent(event: RunEvent): RunEvent {
    const args: Record<string, string> = {};
    for (const [key, value] of Object.entries(event.args)) {
      args[key] = this.#redactor.redact(value);
    }
    const out: RunEvent = {
      at: event.at,
      tool: event.tool,
      actor: event.actor,
      outcome: event.outcome,
      args,
    };
    if (event.detail !== undefined) {
      out.detail = this.#redactor.redact(event.detail);
    }
    // Copied explicitly, because this rebuilds the event field by field and
    // anything not named here is silently dropped — and redacted like every
    // other field. Role names are normally an operator's own identifiers, which
    // the redactor leaves untouched since it only substitutes known secret
    // values; running them through it anyway costs nothing and means this
    // function has no field whose safety rests on an assumption about where its
    // value came from.
    if (event.roles !== undefined) {
      out.roles = event.roles.map((role) => this.#redactor.redact(role));
    }
    return out;
  }

  /** The external signals received so far, as a read-only map. */
  signals(): ReadonlyMap<string, SignalRecord> {
    return new Map(Object.entries(this.#record.signals));
  }

  /** A {@link TargetStateHandle} bound to `name`, persisting through this writer. */
  stateHandle(name: string): TargetStateHandle {
    const write = (patch: Record<string, JsonValue>): Promise<boolean> => {
      const redacted: Record<string, JsonValue> = {};
      for (const [key, value] of Object.entries(patch)) {
        redacted[key] = redactJson(value, this.#redactor);
      }
      return this.#update((record) => {
        const target = ensureTarget(record, name);
        target.meta = { ...target.meta, ...redacted };
      });
    };
    return {
      get: () => ({ ...(this.#record.targets[name]?.meta ?? {}) }),
      // One write, two ways to ask about it: `set` discards the answer, which
      // is what almost every body wants.
      set: async (patch) => void await write(patch),
      trySet: write,
    };
  }

  /**
   * Commit the intent to run `effect` on `target`, before its body does
   * anything.
   *
   * Returns `"skip"` when the effect is already recorded `done` — the no-op that
   * makes a re-drive after a completed effect harmless — and `"run"` once the
   * intent is armed `pending`. A previous `failed` attempt is re-armed and
   * `attempts` goes up.
   *
   * Unlike every other method here this is **strict**: it resolves only once the
   * write has landed, and throws otherwise. A caller that cannot record its
   * intent must not perform the effect, because nothing would then know to
   * re-drive it — the whole point is that the record leads the side effect
   * rather than trailing it.
   *
   * @throws {RunNotActiveError} if the run is no longer `running` — see
   * {@link "#applyStrict"} for why that check is what stops a stale process
   * writing over a settled run.
   */
  beginEffect(target: string, effect: string): Promise<"run" | "skip"> {
    const at = this.#now();
    let gate: "run" | "skip" = "run";
    return this.#updateStrict((record) => {
      const state = ensureTarget(record, target);
      const effects = state.effects ?? {};
      state.effects = effects;
      const existing = effects[effect];
      if (existing?.status === "done") {
        gate = "skip";
        return;
      }
      gate = "run";
      effects[effect] = {
        status: "pending",
        intentAt: existing?.intentAt ?? at,
        attempts: (existing?.attempts ?? 0) + 1,
      };
    }).then(() => gate);
  }

  /**
   * Record that `effect` on `target` finished, or failed.
   *
   * Strict for the same reason as {@link beginEffect}, from the other side: a
   * lost `done` leaves the effect `pending`, and a later resume drives it again.
   * That is survivable — the contract is at-least-once — but it should be
   * reported rather than silently absorbed.
   */
  markEffectSettled(
    target: string,
    effect: string,
    ok: boolean,
    error?: string,
  ): Promise<void> {
    const at = this.#now();
    const message = error === undefined
      ? undefined
      : this.#redactor.redact(error);
    return this.#updateStrict((record) => {
      const state = ensureTarget(record, target);
      const effects = state.effects ?? {};
      state.effects = effects;
      const existing = effects[effect];
      // Never write over a completed effect. Once two processes can share a
      // running run, a re-applied `failed` from the slower one would bury a
      // `done` the faster one already recorded — leaving the record claiming an
      // effect failed when it had in fact succeeded.
      if (existing?.status === "done") return;
      effects[effect] = {
        status: ok ? "done" : "failed",
        intentAt: existing?.intentAt ?? at,
        attempts: existing?.attempts ?? 1,
        settledAt: at,
        ...(message === undefined ? {} : { error: message }),
      };
    });
  }

  /** Serialise `mutator` after all pending writes, then persist (best-effort). */
  /**
   * {@link "#update"} for the transitions whose caller has no use for whether
   * the write landed — the run's own status bookkeeping, which reports a
   * dropped write through the warning and the `degraded` flag rather than to a
   * caller. Only a target's `set` hands the answer back to a build body.
   */
  #updateVoid(
    mutator: (record: RunRecord) => void,
    options: { evenIfDisowned?: boolean } = {},
  ): Promise<void> {
    return this.#update(mutator, options).then(() => {});
  }

  #update(
    mutator: (record: RunRecord) => void,
    options: { evenIfDisowned?: boolean } = {},
  ): Promise<boolean> {
    // Stored and returned as the *same* promise, as it always was. Deriving a
    // second one for the chain would leave that copy's rejection unhandled —
    // and `#applyAndPersist` can reject, because the warning callback it calls
    // is outside its try (a reporter writing to a closed pipe throws). Deno
    // kills the process on an unhandled rejection, so `zuke build | head -1`
    // would exit 1 for want of a `.catch` nobody could see.
    const landed = this.#chain.then(() =>
      this.#applyAndPersist(mutator, options.evenIfDisowned === true)
    );
    this.#chain = landed;
    return landed;
  }

  /**
   * Serialise `mutator` like {@link "#update"}, but hand its failure to the
   * caller.
   *
   * The chain deliberately does not inherit the rejection. `#chain` is shared by
   * every write on this writer, so assigning it a rejected promise would make
   * each later best-effort write reject too — one failed effect intent would
   * take the run's whole bookkeeping down with it. The caller gets the real
   * promise; the chain gets a settled copy that only preserves ordering.
   */
  #updateStrict(mutator: (record: RunRecord) => void): Promise<void> {
    const result = this.#chain.then(() => this.#applyStrict(mutator));
    this.#chain = result.then(() => {}, () => {});
    return result;
  }

  /**
   * Apply `mutator` and CAS-write, refusing to write to a run that is not
   * `running` and throwing rather than dropping the write.
   *
   * The status check is the important half, and it is checked again after every
   * re-read. A process can be alive and holding a stale view of a run another
   * process has already settled — a sweeper that reaped it past its deadline,
   * say. The best-effort path handles that by re-applying its mutation onto the
   * settling record and carrying on, which is right for bookkeeping and wrong
   * for an effect: it would arm the intent and let the body post a result over
   * the one the settler already published. For a merge gate that is a green
   * check on top of a red one, so an effect write to a non-`running` run is
   * refused outright.
   *
   * The executor is still told, via `onExternalCancel`, so it stops rather than
   * carrying on to the next target.
   */
  /** Put the live record back as `before` was, in place — see {@link "#applyStrict"}. */
  #restore(before: RunRecord): void {
    for (const key of Object.keys(this.#record)) {
      if (!Object.hasOwn(before, key)) {
        Reflect.deleteProperty(this.#record, key);
      }
    }
    Object.assign(this.#record, before);
  }

  async #applyStrict(mutator: (record: RunRecord) => void): Promise<void> {
    if (this.#disowned) {
      throw new RunNotActiveError(this.#record.id, this.#record.status);
    }
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      if (this.#record.status !== "running") {
        throw new RunNotActiveError(this.#record.id, this.#record.status);
      }
      // The mutation is applied to the live record, so a throw would otherwise
      // leave it there for the next write that lands to persist — recording an
      // intent for an effect that provably never ran, and making the body's
      // first execution report itself as a re-drive. Keep a copy so a refusal
      // really does leave nothing behind.
      //
      // The whole record, not just `targets`: today both strict mutators touch
      // only target rows, but a snapshot scoped to what the *current* callers
      // happen to write is a guard that silently stops guarding the moment
      // somebody adds a third. `updatedAt` is part of it — a refused write must
      // not leave the record claiming a modification time no write ever landed.
      //
      // Restored *into* the live record rather than by swapping the reference,
      // because `snapshot()` hands that object out and a compensation walk holds
      // it across awaits; replacing it would leave that walk reading a record
      // nothing writes to any more. A top-level key the mutator added where
      // none existed — `locks` on a run's first run-held lock — is deleted on
      // the way back, which a plain `Object.assign` would leave behind.
      const before = structuredClone(this.#record);
      mutator(this.#record);
      this.#record.updatedAt = this.#now();
      let result;
      try {
        result = await this.#store.putRun(this.#record, this.#version);
      } catch (error) {
        this.#restore(before);
        throw error;
      }
      if (result.ok) {
        this.#persisted(result.version);
        return;
      }
      // Another writer moved the record on. Re-read a fresh base and re-apply on
      // the next pass — the mutation just applied is discarded with the stale
      // base, exactly as in the best-effort path.
      const fresh = await this.#store.getRun(this.#record.id).catch(
        (error: unknown) => {
          this.#restore(before);
          throw error;
        },
      );
      if (fresh === null) {
        this.#restore(before);
        throw new Error(
          `state: run "${this.#record.id}" vanished from the store while ` +
            `recording an effect; refusing to run it without a durable intent`,
        );
      }
      this.#adoptFreshBase(fresh);
      if (fresh.record.status !== "running") {
        this.#onExternalCancel?.();
        throw new RunNotActiveError(fresh.record.id, fresh.record.status);
      }
    }
    // The last attempt's mutation went with the stale base it was applied to,
    // and no later write carries it — the same permanent loss the best-effort
    // path marks, so mark it the same way. It matters here because a resume
    // that cannot trust the record is exactly what `--resume-degraded` makes
    // an operator opt into before a non-idempotent step is repeated.
    this.#lostWrite(
      `state: gave up recording an effect on run "${this.#record.id}" after ` +
        `${MAX_RETRIES} conflicting writes`,
    );
    throw new Error(
      `state: gave up recording an effect on run "${this.#record.id}" after ` +
        `${MAX_RETRIES} conflicting writes`,
    );
  }

  /**
   * Report a dropped write whose mutation is **permanently lost**, and mark the
   * record `degraded` so a later reader — a resume above all — knows its
   * per-target progress may be missing a transition that really happened.
   *
   * Only two sites are lossy. Giving up after `MAX_RETRIES` conflicts is one:
   * the final attempt applied the mutation to a base that was then replaced by
   * the freshly-read record, so nothing carries it forward. A failed re-apply
   * onto a cancelling record is the other: the canceller owns finalisation from
   * there, so no later write of ours will land to re-persist it.
   *
   * The flag rides along with the next write that *does* land — the failing
   * write, by definition, could not carry it. Losing a write stays non-fatal;
   * this only records that it happened.
   */
  #lostWrite(message: string): void {
    this.#record.degraded = true;
    this.#warn?.(message);
  }

  /**
   * Report a dropped write whose mutation is **retained**: both the vanished-run
   * path and the store-error path leave the mutation applied to `this.#record`,
   * so any later write that lands re-persists it. Nothing was lost, so the
   * record is deliberately *not* marked `degraded` — that flag means "a mutation
   * was permanently lost", and setting it here would make a resume refuse a
   * record with nothing missing.
   */
  #retainedWrite(message: string): void {
    this.#retainedPending = true;
    this.#warn?.(message);
  }

  /**
   * Adopt a freshly read record as the new base after a conflict.
   *
   * Both persist paths — the best-effort one and the strict one an effect
   * uses — have to do exactly this, and having it twice is how they drifted:
   * the retained-write check was added to one copy and not the other, so an
   * effect's conflict went on destroying a waiting mutation silently. One
   * implementation, so the next thing either path learns, both learn.
   */
  #adoptFreshBase(fresh: { record: RunRecord; version: string }): void {
    // A mutation dropped earlier was still living in the record about to be
    // replaced, and the fresh base has never seen it: the write that was going
    // to carry it is the one that just conflicted. That is a permanent loss,
    // so it is reported as one — `degraded` is what stops a later resume
    // trusting the record.
    if (this.#retainedPending) {
      this.#lostWrite(
        `state: an earlier update to run "${this.#record.id}" was held ` +
          `back and is now lost — the write meant to carry it conflicted, ` +
          `and the record it was waiting in has been replaced`,
      );
      this.#retainedPending = false;
    }
    // Carry the degraded flag across: whoever wrote the record in the store
    // never saw the write we already lost.
    const degraded = this.#record.degraded;
    this.#record = fresh.record;
    this.#record.degraded ||= degraded;
    this.#version = fresh.version;
  }

  /**
   * Note that a write reached the store: adopt its version, and clear any
   * retained mutation, which that write has just carried.
   *
   * Both persist paths land writes, and both have to clear — a flag left armed
   * after the mutation reached the store makes the *next* conflict report a
   * loss that never happened, and a spuriously degraded record is one a resume
   * refuses.
   */
  #persisted(version: string): void {
    this.#version = version;
    this.#retainedPending = false;
  }

  /** Apply `mutator` and CAS-write, re-reading and retrying on conflict. */
  async #applyAndPersist(
    mutator: (record: RunRecord) => void,
    evenIfDisowned = false,
  ): Promise<boolean> {
    if (this.#disowned && !evenIfDisowned) return false;
    try {
      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        mutator(this.#record);
        this.#record.updatedAt = this.#now();
        const result = await this.#store.putRun(this.#record, this.#version);
        if (result.ok) {
          this.#persisted(result.version);
          return true;
        }
        // Another writer moved the record on: re-read a FRESH base and re-apply
        // the mutator to it on the next iteration. If the run has vanished
        // (deleted/pruned mid-write) there is no clean base to CAS onto — and
        // the in-memory record already carries this mutation, so re-running the
        // mutator on it would double-apply (e.g. push an audit event twice).
        // Drop this best-effort write instead (F12).
        const fresh = await this.#store.getRun(this.#record.id);
        if (fresh === null) {
          this.#retainedWrite(
            `state: run "${this.#record.id}" vanished from the store ` +
              `mid-write; dropping one update`,
          );
          return false;
        }
        this.#adoptFreshBase(fresh);
        // Another process has taken the run's outcome: a `zuke cancel`, or a
        // sweep settling a run it found abandoned or past its deadline. Re-apply
        // our (target-level) change onto its record — so a just-settled
        // `succeeded` target isn't lost to the settler's compensation walk — but
        // never revert the status it wrote. Then signal the run to abort: what
        // happens next is the settler's to decide.
        //
        // Every status but our own two matters here, not just the cancel pair.
        // A sweep leaves a run `failed`, and a run this process then finishes
        // would otherwise re-apply `succeeded` over it and report success — a
        // green result for work another process had already unwound.
        if (isSettledElsewhere(fresh.record.status)) {
          const settledStatus = fresh.record.status;
          this.#settledElsewhere = true;
          mutator(this.#record);
          this.#record.status = settledStatus;
          this.#record.updatedAt = this.#now();
          const reapply = await this.#store.putRun(
            this.#record,
            this.#version,
          );
          if (reapply.ok) {
            // Not `#persisted`: `#adoptFreshBase` above already settled any
            // retained mutation, so there is never one left to clear here.
            this.#version = reapply.version;
          } else {
            // The canceller finalises the run from here, so no later write of
            // ours lands to carry this mutation: it is gone for good.
            this.#lostWrite(
              `state: run "${this.#record.id}" was settled elsewhere and ` +
                `re-applying one update onto its record conflicted; ` +
                `losing that update`,
            );
          }
          this.#onExternalCancel?.();
          return reapply.ok;
        }
      }
      this.#lostWrite(
        `state: gave up persisting run "${this.#record.id}" after ` +
          `${MAX_RETRIES} conflicting writes`,
      );
      return false;
    } catch (error) {
      this.#retainedWrite(
        `state: failed to persist run "${this.#record.id}": ${
          messageOf(error)
        }`,
      );
      return false;
    }
  }
}

/**
 * A no-op {@link TargetStateHandle} for runs with no store: `set` retains the
 * patch in memory for the current process so `get` is consistent within the
 * run, but nothing is persisted.
 */
export function inMemoryStateHandle(): TargetStateHandle {
  const meta: Record<string, JsonValue> = {};
  return {
    get: () => ({ ...meta }),
    set: (patch) => {
      Object.assign(meta, patch);
      return Promise.resolve();
    },
    // Nothing is persisted, but nothing is dropped either: the patch is
    // retained for this process, which is all a build with no store asked for.
    // Answering `false` here would make every such write look failed.
    trySet: (patch) => {
      Object.assign(meta, patch);
      return Promise.resolve(true);
    },
  };
}
