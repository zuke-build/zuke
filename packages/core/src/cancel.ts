// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Cancel a run and run its compensations — the cancellation half of the
 * durable-run lifecycle (see `./resume.ts` for the resume half, and
 * `./target.ts` `.onCancel(...)` for the authoring surface).
 *
 * {@link cancelRun} takes a build and a run id, transitions the run
 * `running`/`suspended → cancelling` (a compare-and-swap so a live owning
 * process observes the change and stops — see
 * {@link "./state/writer.ts".RunStateWriter}), runs the **compensations** of the
 * targets that had already succeeded — in reverse topological order, so later
 * work is unwound before the work it built on — releases the run's grip on any
 * locks (the owning process frees them as it aborts; the TTL is the backstop),
 * and settles the record as `cancelled`. A second cancel of an
 * already-terminal run is a friendly no-op.
 *
 * A compensation body gets a normal {@link TargetContext} whose `state` exposes
 * **the original target's** persisted metadata — a deploy that recorded
 * `{ slot: "sit-7" }` can be rolled back from exactly that slot. Compensation
 * failures are recorded but never stop the walk (cleanup is maximal).
 *
 * On a record marked {@link "./state/types.ts".RunRecord.degraded} — one that
 * lost a state write for good — a target's recorded status is no longer proof of
 * what happened, so the walk also compensates every target whose success cannot
 * be ruled out, and says in its output why (see {@link isUnproven}).
 *
 * The same {@link runCompensations} walk is reused by the executor for an
 * in-process cancellation (Ctrl-C / an aborted `options.signal`).
 *
 * @module
 */

import { releaseRunLocks } from "./run_locks.ts";
import { type Build, discoverTargets, resolveOrderingEdges } from "./build.ts";
import { buildRunPlan, type RunPlan } from "./run_plan.ts";
import { defaultReadEnv, messageOf, runWithTimeout } from "./internal.ts";
import {
  consoleReporter,
  escapingReporter,
  type Reporter,
  silentReporter,
} from "./reporter.ts";
import { detectCiHost } from "./host.ts";
import { type OrderingEdge, planGraph } from "./graph.ts";
import { discoverParameters, resolveParameters } from "./params.ts";
import { Redactor } from "./redact.ts";
import {
  cloneTarget,
  type ForEachSpec,
  type JsonValue,
  type TargetBuilder,
  type TargetContext,
  type TargetStateHandle,
} from "./target.ts";
import { outcomesFromRecord } from "./run_support.ts";
import { loadOwnedRun } from "./ownership.ts";
import type { StateStore } from "./state/store.ts";
import { resolveRunStore } from "./run_store.ts";
import { acquireCancelLock } from "./state/cancel_lock.ts";
import { acquireLease, RUN_LEASE_PREFIX } from "./state/run_lease.ts";
import { replayableParams, resolveActor } from "./state/record.ts";
import { settleUnreachedTargets } from "./state/settle.ts";
import {
  isTerminalRunStatus,
  type RunEvent,
  type RunRecord,
  type RunStatus,
  type SignalRecord,
  type TargetRunStatus,
} from "./state/types.ts";

/** How many times a conflicting cancel CAS is re-read and retried. */
const MAX_RETRIES = 10;

/**
 * A status a run can be settled into from outside the process running it.
 *
 * `"cancelled"` is what an operator's `zuke cancel` means; `"failed"` is what a
 * sweep means when it settles a run that has passed its deadline. They share
 * every step — the lock, the transition, the compensation walk — and differ only
 * in the status left behind and how it is described.
 */
export type SettlementTerminal = "cancelled" | "failed";

/**
 * A never-aborted signal handed to compensation bodies: the run is already being
 * cancelled, but the cleanup itself must run to completion.
 */
const NEVER_ABORTED: AbortSignal = new AbortController().signal;

/**
 * How a compensation walk's result reads in an operator's log: how many cleanups
 * ran, and — only when there were any — how many of them failed.
 *
 * Module-internal: shared with `./execute_cancel.ts` and `./resume.ts` so the
 * three places that narrate a walk cannot word it differently. Deliberately not
 * the same string as {@link cancelEvent}'s `detail`, which is a persisted audit
 * field rather than a line of prose.
 *
 * Takes the two fields it reads rather than a whole {@link CompensationOutcome},
 * because the resume path narrates a {@link CancelResult}, which carries the same
 * two but not the audit `attempts`.
 */
export function compensationSummary(
  outcome: {
    readonly compensated: readonly string[];
    readonly failures: readonly CompensationFailure[];
  },
): string {
  const failed = outcome.failures.length;
  return `${outcome.compensated.length} compensation(s) ran${
    failed > 0 ? `, ${failed} failed` : ""
  }`;
}

/**
 * What a settlement says when another process is still executing the run: the
 * cleanup in its bodies runs there, not here, and its locks come back after.
 */
export const OWNER_STOPPING =
  "Another process is executing this run: it stops the run's commands within " +
  "its status poll, runs their own cleanup there, and then releases the " +
  "run's locks.";

/**
 * The line every path prints on discovering that another process owns this run's
 * cancellation: it runs the compensations and settles the record, so this one
 * stops.
 *
 * Module-internal: shared with `./execute_cancel.ts` and `./executor.ts`.
 */
export function cancelledElsewhere(runId: string): string {
  return `Run ${runId} cancelled by another process — stopping.`;
}

/** An empty compensation outcome (nothing ran, nothing failed). */
const EMPTY_OUTCOME: CompensationOutcome = {
  compensated: [],
  failures: [],
  attempts: [],
};

/** One compensation to run: the target undoing an original, plus that original's meta. */
interface CompensationStep {
  /** The compensation target (its `.executes(...)` body is run). */
  compensation: TargetBuilder;
  /** The name of the succeeded target this compensation undoes. */
  forTarget: string;
  /** The original target's persisted metadata, exposed to the body via `ctx.state`. */
  meta: Record<string, JsonValue>;
  /**
   * How `forTarget` is recorded when the step was selected **only** because the
   * record is {@link "./state/types.ts".RunRecord.degraded} — its settlement was
   * never proven. Absent for a step whose target is recorded `succeeded` (or an
   * in-flight fan-out item), which is compensated on any record.
   */
  unproven?: string;
}

/** A compensation that threw during the cancel walk (recorded, non-fatal). */
export interface CompensationFailure {
  /** The compensation target that failed. */
  target: string;
  /** The original target whose compensation this was. */
  forTarget: string;
  /** The failure message. */
  error: string;
}

/** One attempted compensation, for the run's audit trail (see {@link compensationEvents}). */
export interface CompensationAttempt {
  /** The succeeded/in-flight target this compensation undid (e.g. a fan-out item `deploy[repo-a].push`). */
  forTarget: string;
  /** The name of the compensation target that ran. */
  compensation: string;
  /** True when the body completed, false when it threw or timed out. */
  ok: boolean;
}

/** What a compensation walk did: which cleanups ran, and which threw. */
export interface CompensationOutcome {
  /** Names of compensation targets whose bodies completed. */
  compensated: string[];
  /** Compensations that threw (the walk continued past each). */
  failures: CompensationFailure[];
  /** Every attempted compensation in run order, for per-target audit events. */
  attempts: CompensationAttempt[];
}

/** Dependencies for {@link runCompensations}. */
export interface CompensationDeps {
  /** The run id, stamped on every compensation's {@link TargetContext}. */
  runId: string;
  /**
   * The run's resolved plan, read by a compensation body via `ctx.plan()` —
   * the same graph this walk is ordered by.
   *
   * Resolved by **this** process, which for an out-of-process `zuke cancel` is
   * not the process that ran the build: if the build class has changed since,
   * or the lazy `orderWith` provider answers differently (or is unreachable, so
   * the walk degrades to base topological order), this plan can differ from the
   * one the original run's bodies read.
   */
  plan: RunPlan;
  /** The run's received signals, exposed to compensation bodies via `ctx.signals`. */
  signals: ReadonlyMap<string, SignalRecord>;
  /** Where the walk narrates its progress. */
  reporter: Reporter;
  /**
   * Masks secrets in a compensation's failure message before it is recorded,
   * returned, or printed — a failed shell command's error can carry a secret in
   * its argv. When absent, messages are used verbatim (no secrets are known).
   */
  redactor?: Redactor;
  /**
   * Extra compensation steps run **before** the reverse-topological walk — used
   * by a timed-out wait whose `onTimeout` names a specific compensation target.
   */
  extra?: CompensationStep[];
  /**
   * Asked before each compensation whether this process still owns the run.
   *
   * A walk can be long — real rollbacks talk to real systems — and a lease is
   * lost by lapsing, which a process busy doing exactly that can manage without
   * ever being unhealthy (a compensation that blocks the event loop stops the
   * heartbeat firing). If the claim changes hands mid-walk, every remaining
   * compensation would be unwinding work the new holder is rebuilding. The walk
   * stops instead, reporting what it had already undone.
   */
  stop?: () => boolean;
}

/** An in-memory {@link TargetStateHandle} seeded with a target's persisted meta. */
function seededStateHandle(seed: Record<string, JsonValue>): TargetStateHandle {
  // A compensation reads the original target's recorded meta; writes stay
  // in-memory (the run is ending, so persisting cleanup state adds no value).
  const meta: Record<string, JsonValue> = { ...seed };
  return {
    get: () => ({ ...meta }),
    set: (patch) => {
      Object.assign(meta, patch);
      return Promise.resolve();
    },
    // In-memory by design, so the patch is never dropped and `true` is the
    // honest answer — see the note above about not persisting cleanup state.
    // A compensation runs only for a run that HAS a store, so this is the one
    // durable-run context whose writes never reach it; `TargetStateHandle`
    // names compensations in its carve-out for exactly that reason.
    trySet: (patch) => {
      Object.assign(meta, patch);
      return Promise.resolve(true);
    },
  };
}

/**
 * Run the compensations for a cancelled run: every succeeded target that
 * declared `.onCancel(...)`, in reverse topological order (later successes
 * unwound first) — plus, on a `degraded` record, every target whose settlement
 * was never proven ({@link isUnproven}). Each compensation body gets a normal
 * {@link TargetContext} whose `state` exposes the original target's persisted
 * metadata. A compensation that throws is recorded and the walk continues.
 * Shared by {@link cancelRun} and the executor's in-process cancellation.
 */
export async function runCompensations(
  order: TargetBuilder[],
  record: RunRecord,
  deps: CompensationDeps,
): Promise<CompensationOutcome> {
  const redact = (message: string): string =>
    deps.redactor ? deps.redactor.redact(message) : message;
  const compensated: string[] = [];
  const failures: CompensationFailure[] = [];
  const attempts: CompensationAttempt[] = [];
  const steps: CompensationStep[] = [...(deps.extra ?? [])];
  // A record that lost a state write for good cannot be read as a settled
  // account of what ran, so the walk widens: anything whose success cannot be
  // ruled out is compensated. Say so once, up front.
  const degraded = record.degraded === true;
  if (degraded) {
    deps.reporter.info(
      `cancel: this run's record is incomplete — a state write was ` +
        `permanently lost, so every target whose success cannot be ruled out ` +
        `is compensated.`,
    );
  }
  // Reverse topological order: undo the work that ran last before the work it
  // was built on.
  for (const t of [...order].reverse()) {
    const name = t.name_ ?? "";
    // A `.forEach(...)` fan-out parent's per-item sub-targets are materialised at
    // run time — they aren't in the static `order`, so the walk can't reach their
    // `.onCancel(...)` directly. Re-materialise the parent and collect each
    // succeeded/in-flight item's own compensation, matched by name against the
    // record. Item compensations run before the parent's own (batch-level) one.
    if (t.forEach_ !== undefined) {
      steps.push(
        ...collectForEachSteps(
          t,
          t.forEach_,
          record,
          failures,
          attempts,
          deps.reporter,
        ),
      );
    }
    const status = record.targets[name]?.status;
    const possiblySucceeded = degraded && isUnproven(status);
    // A forced `succeeded` counts even before the run has reached the target.
    // The operator asserted the target's effects exist — that is the whole
    // difference between forcing `succeeded` and forcing `skipped` — so a
    // cancel that lands in between must still unwind them. Reading only the
    // status would make the two forced outcomes indistinguishable here, while
    // the row is still `pending`.
    const forcedSucceeded = record.overrides?.[name]?.outcome === "succeeded";
    if (status !== "succeeded" && !possiblySucceeded && !forcedSucceeded) {
      continue;
    }
    if (t.onCancel_ === undefined) continue;
    // The thunk is user code: a throw here must be recorded, not allowed to
    // escape and wedge the run mid-cancel (cleanup stays maximal).
    let compensation: TargetBuilder | undefined;
    try {
      compensation = t.onCancel_();
    } catch (error) {
      const message = redact(messageOf(error));
      failures.push({
        target: `${name}.onCancel`,
        forTarget: name,
        error: message,
      });
      // Record the resolution failure as an attempt too, so the per-target
      // `compensate` events match the summary event's failed count.
      attempts.push({
        forTarget: name,
        compensation: `${name}.onCancel`,
        ok: false,
      });
      deps.reporter.error(
        `✘ .onCancel() thunk for "${name}" threw: ${message}`,
      );
      continue;
    }
    if (compensation === undefined) {
      deps.reporter.error(
        `cancel: target "${name}" .onCancel() resolved to undefined — ` +
          `skipping. Declare the compensation above "${name}", or pass a thunk.`,
      );
      continue;
    }
    steps.push({
      compensation,
      forTarget: name,
      meta: record.targets[name]?.meta ?? {},
      ...(possiblySucceeded ? { unproven: describeUnproven(status) } : {}),
    });
  }

  // One snapshot for the whole walk: the record is not being written while the
  // compensations run, and a per-step rebuild would say the same thing.
  const outcomes = outcomesFromRecord(record.targets);

  for (const step of steps) {
    // Asked before each step, not once up front: the claim can change hands
    // *during* a walk, which is long by nature — real rollbacks talk to real
    // systems, and a compensation that blocks the event loop stops the lease
    // heartbeat firing without the process being unhealthy at all. Every step
    // from that point would be undoing work the new holder is rebuilding.
    if (deps.stop?.() === true) {
      deps.reporter.info(
        `cancel: this run was taken over by another process mid-rollback — ` +
          `stopping after ${compensated.length} compensation(s). The rest are ` +
          `whoever holds the run now to decide on.`,
      );
      break;
    }
    const compName = step.compensation.name_ ??
      `${step.forTarget}.onCancel`;
    const body = step.compensation.fn_;
    if (body === undefined) {
      deps.reporter.info(
        `cancel: compensation "${compName}" for "${step.forTarget}" has no ` +
          `body — skipping.`,
      );
      continue;
    }
    // Built once each, so `stateOf(self) === state` holds here too — the
    // invariant `TargetContext.stateOf` documents.
    const ownState = seededStateHandle(step.meta);
    const otherState = new Map<string, TargetStateHandle>();
    const ctx: TargetContext = {
      runId: deps.runId,
      target: compName,
      plan: () => deps.plan,
      signal: NEVER_ABORTED,
      state: ownState,
      // A compensation runs off the durable graph, so only its own seeded state
      // is available; other targets read as empty here. One handle per name,
      // because a fresh one per call drops every write into a throwaway the
      // next call cannot see — and reports that drop as a successful write.
      stateOf: (t) => {
        if (t === compName) return ownState;
        const existing = otherState.get(t);
        if (existing !== undefined) return existing;
        const handle = seededStateHandle({});
        otherState.set(t, handle);
        return handle;
      },
      // Outcomes, unlike state, come from the record the walk is reading — so a
      // compensation can ask what actually happened to the run it is undoing,
      // including in a process that never executed any of it.
      outcomeOf: (t) => outcomes.get(t),
      outcomes: () => outcomes,
      signals: deps.signals,
      dryRun: false,
      // A compensation has no row in a build summary — the walk runs after the
      // run it undoes has ended — so there is nowhere for a note to go.
      reportSummary: () => {},
    };
    try {
      deps.reporter.info(
        `↩ compensating ${step.forTarget} → ${compName}` +
          (step.unproven === undefined ? "" : ` — the run record is ` +
            `incomplete and "${step.forTarget}" is ${step.unproven}, so its ` +
            `success could not be ruled out`),
      );
      // Honour the compensation's own `.timeout()` so a hung cleanup can't wedge
      // the walk (and leave the record non-terminal); no default, like a body.
      await runWithTimeout(() => body(ctx), step.compensation.timeout_);
      compensated.push(compName);
      attempts.push({
        forTarget: step.forTarget,
        compensation: compName,
        ok: true,
      });
    } catch (error) {
      const message = redact(messageOf(error));
      failures.push({
        target: compName,
        forTarget: step.forTarget,
        error: message,
      });
      attempts.push({
        forTarget: step.forTarget,
        compensation: compName,
        ok: false,
      });
      deps.reporter.error(`✘ compensation ${compName} failed: ${message}`);
    }
  }
  return { compensated, failures, attempts };
}

/**
 * Collect the per-item compensation steps of a `.forEach(...)` fan-out parent.
 * The sub-targets live on ephemeral builders materialised at run time, so cancel
 * — which may be a fresh process with no live builders — re-runs
 * {@link ForEachSpec.materialize} and matches each stage sub-target **by name**
 * (`parent[key].stage`) against the record. A sub-target that succeeded, or was
 * still in-flight when the cancel landed (an item mid-deploy has partial work to
 * undo), whose re-materialised twin declared `.onCancel(...)`, contributes a
 * step. A stage that is itself a fan-out is recursed into, so nested items'
 * compensations are reached too. Steps come back newest-first so later
 * stages/items unwind before earlier ones. A `materialize()` that throws is
 * recorded as a failure and skipped — never a crash; a record row with no
 * re-materialised twin (a non-deterministic item list) is reported as skipped
 * rather than silently dropped.
 */
function collectForEachSteps(
  parent: TargetBuilder,
  spec: ForEachSpec,
  record: RunRecord,
  failures: CompensationFailure[],
  attempts: CompensationAttempt[],
  reporter: Reporter,
): CompensationStep[] {
  const steps: CompensationStep[] = [];
  const materialised = new Set<string>();
  collectForEachInto(
    parent,
    spec,
    record,
    failures,
    attempts,
    reporter,
    materialised,
    steps,
  );
  // A non-deterministic item list can leave a recorded item with no
  // re-materialised twin: its compensation can't be found. Flag it rather than
  // silently dropping it. Run once, at the top level, against the full set of
  // every descendant sub-target name (so nested items don't false-warn).
  const prefix = `${parent.name_ ?? ""}[`;
  for (const [rowName, row] of Object.entries(record.targets)) {
    if (!rowName.startsWith(prefix) || materialised.has(rowName)) continue;
    if (!isItemCompensable(row.status, record.degraded === true)) continue;
    reporter.error(
      `cancel: fan-out item "${rowName}" has no matching re-materialised item ` +
        `— its compensation is skipped (is the item list deterministic?).`,
    );
  }
  // Reverse once at the top: later stages/items (and nested items) unwind first.
  return steps.reverse();
}

/**
 * Recursive worker for {@link collectForEachSteps}: materialise `parent`, append
 * each eligible item's compensation step to `out` in forward order, recurse into
 * any stage that is itself a fan-out, and register every descendant sub-target
 * name in `materialised`. A resolution failure (materialize or a thunk throwing)
 * is recorded in both `failures` and `attempts` so the audit trail stays
 * consistent, and never escapes.
 */
function collectForEachInto(
  parent: TargetBuilder,
  spec: ForEachSpec,
  record: RunRecord,
  failures: CompensationFailure[],
  attempts: CompensationAttempt[],
  reporter: Reporter,
  materialised: Set<string>,
  out: CompensationStep[],
): void {
  const parentName = parent.name_ ?? "";
  let items: ReturnType<ForEachSpec["materialize"]>;
  try {
    items = spec.materialize();
  } catch (error) {
    failures.push({
      target: `${parentName}.forEach`,
      forTarget: parentName,
      error: messageOf(error),
    });
    attempts.push({
      forTarget: parentName,
      compensation: `${parentName}.forEach`,
      ok: false,
    });
    reporter.error(
      `✘ cancel: re-materialising "${parentName}" for per-item ` +
        `compensation threw: ${messageOf(error)}`,
    );
    return;
  }
  for (const { key, stages } of items) {
    for (const [stage, declared] of Object.entries(stages)) {
      const subName = `${parentName}[${key}].${stage}`;
      // Name a clone, as the executor does, so a nested fan-out reconstructs its
      // grandchildren under the same `parent[key].stage[innerKey].innerStage`
      // names — without renaming the factory's own builder. The factory may hand
      // back a builder the build also declares as a target, and renaming it in
      // place would make the rest of this walk look that target's compensation
      // decision up under the sub-target's name.
      const sub = cloneTarget(declared);
      sub.name_ = subName;
      materialised.add(subName);
      // A stage that is itself a fan-out: recurse so nested items' onCancel runs.
      if (sub.forEach_ !== undefined) {
        collectForEachInto(
          sub,
          sub.forEach_,
          record,
          failures,
          attempts,
          reporter,
          materialised,
          out,
        );
      }
      const status = record.targets[subName]?.status;
      const degraded = record.degraded === true;
      if (!isItemCompensable(status, degraded)) continue;
      if (sub.onCancel_ === undefined) continue;
      let compensation: TargetBuilder | undefined;
      try {
        compensation = sub.onCancel_();
      } catch (error) {
        failures.push({
          target: `${subName}.onCancel`,
          forTarget: subName,
          error: messageOf(error),
        });
        attempts.push({
          forTarget: subName,
          compensation: `${subName}.onCancel`,
          ok: false,
        });
        reporter.error(
          `✘ .onCancel() thunk for "${subName}" threw: ${messageOf(error)}`,
        );
        continue;
      }
      if (compensation === undefined) {
        reporter.error(
          `cancel: fan-out item "${subName}" .onCancel() resolved to ` +
            `undefined — skipping.`,
        );
        continue;
      }
      out.push({
        compensation,
        forTarget: subName,
        meta: record.targets[subName]?.meta ?? {},
        // `succeeded`/`running` items are compensated on any record; anything
        // else here got in only because the record is degraded.
        ...(status === "succeeded" || status === "running"
          ? {}
          : { unproven: describeUnproven(status) }),
      });
    }
  }
}

/**
 * A fan-out item is worth compensating if it succeeded, or was still running
 * when the cancel landed — an item mid-flight may have partial side effects
 * (a started deploy) its `.onCancel(...)` needs to unwind. On a degraded record
 * an item whose settlement was never proven counts too (see
 * {@link isUnproven}).
 *
 * An out-of-process `zuke cancel` compensates a `running` item from a
 * record snapshot, so if that item's body is still live in the owning process,
 * the compensation can overlap the body's tail. The owner re-reads its record
 * on a timer (`./state/status_watch.ts`) and aborts the run's signal within
 * one interval, which stops the body's `$` commands; a `ctx.state.set(...)`
 * checkpoint notices sooner. A body that ignores its signal still runs on.
 */
function isItemCompensable(
  status: TargetRunStatus | undefined,
  degraded: boolean,
): boolean {
  return status === "succeeded" || status === "running" ||
    (degraded && isUnproven(status));
}

/**
 * Whether `status` leaves a target's **settlement unproven**: no write recording
 * how it ended ever landed, so a target that really did succeed reads exactly
 * like one that never ran (`pending`, `running`, `waiting`, or no row at all).
 *
 * Only consulted on a {@link "./state/types.ts".RunRecord.degraded} record — one
 * that lost a state write for good. There, an unproven target is treated as
 * *possibly succeeded* and compensated: running a cleanup for work that never
 * happened is a no-op for an idempotent compensation, while skipping one for
 * work that did happen leaves a real side effect behind. `failed` and `skipped`
 * are settlements that were recorded, so they are never unproven.
 *
 * `running` is the state a lost settlement usually leaves behind (the target's
 * `markTargetRunning` write landed and the write recording how it ended did
 * not), so it carries the same overlap window {@link isItemCompensable}
 * documents one level down: an out-of-process `zuke cancel` compensates from a
 * record, and if that target's body is in fact still live in the owning process
 * the cleanup can run alongside the body's tail. The owner's status watch
 * aborts the body's `$` commands within one interval; a body that ignores its
 * signal runs on. The executor's own in-process walk has no such window: it
 * runs after every body has settled.
 */
function isUnproven(status: TargetRunStatus | undefined): boolean {
  return status === undefined || status === "pending" ||
    status === "running" || status === "waiting";
}

/** How an unproven target reads in the record, for the reporter's explanation. */
function describeUnproven(status: TargetRunStatus | undefined): string {
  return status === undefined ? "not recorded" : `recorded ${status}`;
}

/**
 * Turn a compensation walk's {@link CompensationAttempt}s into audit events
 * (`tool: "compensate"`), one per attempted cleanup, naming the target it undid
 * (e.g. a fan-out item `deploy[repo-a].push`). Appended alongside the summary
 * {@link cancelEvent} so the trail shows each item's outcome, not just a count.
 * Target names are static identifiers, so nothing here needs redaction.
 */
export function compensationEvents(
  attempts: CompensationAttempt[],
  actor: string,
  at: string,
): RunEvent[] {
  return attempts.map((a) => ({
    at,
    tool: "compensate",
    actor,
    outcome: a.ok ? "ok" : "error",
    args: { target: a.forTarget },
    detail: `${a.forTarget} → ${a.compensation}`,
  }));
}

/** Options for {@link cancelRun}. */
export interface CancelOptions {
  /** The id of the run to cancel. */
  runId: string;
  /**
   * Durable store the run lives in. Defaults to the same resolution as a normal
   * run (explicit → `stateStore()` override → env → `.zuke/runs`); cancel always
   * needs one.
   */
  stateStore?: StateStore | false;
  /** Who to attribute the cancellation to in the audit trail. */
  actor?: string;
  /** Reads an environment variable (secrets re-resolve from here for compensations). */
  readEnv?: (name: string) => string | undefined;
  /** Suppress progress output. */
  silent?: boolean;
  /** Custom reporter; overrides `silent`. */
  reporter?: Reporter;
  /**
   * Extra compensation target names to run first (a timed-out wait whose
   * `onTimeout` names a specific compensation target routes through here).
   */
  also?: string[];
  /**
   * The wait whose expired deadline caused this cancellation, when one did:
   * the target's name and the message describing the miss. Recorded on that
   * target's row as it settles, so the terminal record still says why.
   */
  expiredWait?: { target: string; message: string };
}

/** The outcome of {@link cancelRun}. */
export interface CancelResult {
  /** The run that was cancelled. */
  runId: string;
  /** The run's status after cancelling (`cancelled`, or the terminal status on a no-op). */
  status: RunStatus;
  /** True when the run was already terminal and nothing was done. */
  noop: boolean;
  /** Names of compensation targets whose bodies ran. */
  compensated: string[];
  /** Compensations that threw (recorded, non-fatal). */
  failures: CompensationFailure[];
  /**
   * Another process is still executing the run. It notices the settlement
   * within its status poll, stops the bodies it is running (their own
   * cleanup, such as a `catch` that rolls back, runs there), and then
   * releases the locks the run holds. Until it has, a target that needs
   * those locks is refused.
   */
  ownerStopping: boolean;
}

/**
 * The result of a cancel that settled the run, saying so through `reporter`
 * when the run's own process is still there to stop its commands: `gone` is
 * whether it is not.
 */
function settledResult(
  reporter: Reporter,
  runId: string,
  status: SettlementTerminal,
  outcome: CompensationOutcome,
  gone: boolean,
): CancelResult {
  if (!gone) reporter.info(OWNER_STOPPING);
  return {
    runId,
    status,
    noop: false,
    compensated: outcome.compensated,
    failures: outcome.failures,
    ownerStopping: !gone,
  };
}

/** The result of a cancel that found nothing left to do to the run. */
function noopResult(runId: string, status: RunStatus): CancelResult {
  return {
    runId,
    status,
    noop: true,
    compensated: [],
    failures: [],
    ownerStopping: false,
  };
}

/**
 * Cancel the run `options.runId` for `build`: transition it to `cancelling`
 * (exactly one canceller drives the walk; a live owning process observes the
 * change and aborts), run the compensations of every succeeded target in reverse
 * order, and settle the record as `cancelled`. Idempotent — cancelling an
 * already-terminal run is a friendly no-op.
 *
 * @throws if no state store is configured, or the run does not exist.
 */
export async function cancelRun(
  build: Build,
  options: CancelOptions,
): Promise<CancelResult> {
  return await settleExternally(build, { ...options, terminal: "cancelled" });
}

/** Options for {@link settleExternally}: a cancel, plus the status to settle into. */
export interface SettleOptions extends CancelOptions {
  /** The terminal status to leave the run in. */
  terminal: SettlementTerminal;
  /**
   * The caller has established that no process is working on the run — a reap
   * holding its lease — so a running run's run-held locks are released with
   * the settlement rather than left to an owner that no longer exists.
   */
  ownerGone?: boolean;
}

/**
 * Settle a run from outside the process running it: take the settlement lock,
 * move the record to `cancelling`, unwind the compensations of everything that
 * succeeded, and leave it in `terminal`.
 *
 * {@link cancelRun} is this with `terminal: "cancelled"` — an operator stopping
 * a run. A reaping sweep uses `"failed"` for a run that has passed its deadline:
 * the run did not stop because anyone asked, it ran out of time, and anything
 * waiting on it needs that distinction. The mechanics are identical, and
 * deliberately so — the compensations of an abandoned run have to be unwound
 * just as carefully as those of a cancelled one.
 */
export async function settleExternally(
  build: Build,
  options: SettleOptions,
): Promise<CancelResult> {
  const terminal = options.terminal;
  // How the run's end is described. The status is what matters to a machine;
  // this is what an operator reads in the log.
  const verb = terminal === "cancelled" ? "cancelled" : "failed";
  const readEnv = options.readEnv ?? defaultReadEnv;
  const store = resolveRunStore(
    options.stateStore,
    build.stateStore(),
    readEnv,
  );
  if (store === undefined) {
    throw new Error(
      "cancel: no state store is configured. Set ZUKE_STATE_DIR / " +
        "ZUKE_STATE_URL, override stateStore(), or pass one.",
    );
  }
  const runId = options.runId;
  const actor = resolveActor(options.actor, readEnv);
  const sink = options.reporter ??
    (options.silent ? silentReporter : consoleReporter);
  // Every line below carries text this process did not author: a run id or
  // status another process wrote into the shared state store, an actor, a
  // compensation name, the message of something that threw. On an Actions
  // runner each is parsed for workflow commands, and this module composes no
  // commands of its own — so the whole sink is neutralised, which covers the
  // lines that exist and the ones added later.
  const reporter = detectCiHost(readEnv) === "github"
    ? escapingReporter(sink)
    : sink;
  const now = () => new Date().toISOString();

  // A settlement runs *this* build's compensations against the record, so a run
  // another build owns is refused before the lock is taken. Reported rather than
  // silently skipped: unlike a sweep, this path was handed one run by name, so
  // the caller asked about a run that is not this build's to unwind.
  const initial = await loadOwnedRun(store, runId, "cancel", readEnv);
  if (isTerminalRunStatus(initial.record.status)) {
    reporter.info(
      `Run ${runId} is already ${initial.record.status}; nothing to ` +
        `${terminal === "cancelled" ? "cancel" : "settle"}.`,
    );
    return noopResult(runId, initial.record.status);
  }

  // Hold the per-run cancel lock so exactly one process drives the compensation
  // walk. A live holder (another `zuke cancel`, or the in-process executor)
  // blocks us with a friendly no-op; a crashed holder's lock lapses via the TTL,
  // so we can then safely recover the stranded `cancelling` record (F7).
  const cancelLock = await acquireCancelLock(store, runId, actor, now);
  if (cancelLock === null) {
    const fresh = await store.getRun(runId);
    const status = fresh?.record.status ?? "cancelling";
    reporter.info(
      `Run ${runId} is already being cancelled by another process; ` +
        `nothing to do.`,
    );
    return noopResult(runId, status);
  }
  try {
    // Transition running/suspended → cancelling.
    const transitioned = await transitionToCancelling(
      store,
      runId,
      initial,
      now,
      terminal,
    );
    if (transitioned === "noop") {
      const fresh = await store.getRun(runId);
      const status = fresh?.record.status ?? "cancelled";
      reporter.info(`Run ${runId} is already ${status}; nothing to cancel.`);
      return noopResult(runId, status);
    }
    if (transitioned === "recover") {
      // The run was left `cancelling` by an interrupted cancellation. Because we
      // hold the cancel lock, no other process is compensating it right now (a
      // live one would still hold the lock; a crashed one's lock lapsed via the
      // TTL). Settle it to `cancelled` without re-running compensations — they may
      // not be idempotent, so a second pass is more dangerous than the small
      // chance an interrupted first pass left some cleanup undone. `zuke cancel`
      // becomes retryable, not a dead end.
      // Which terminal the interrupted settlement was heading for is recorded
      // on the run, because this process is not necessarily the one that began
      // it. Absent means `cancelled`: that is what an ordinary cancel intends,
      // and what every record written before the field existed meant.
      const stranded = await store.getRun(runId);
      const recorded = stranded?.record.intendedTerminal ??
        initial.record.intendedTerminal;
      // Anything other than an explicit `failed` settles `cancelled`: that is
      // what an absent field means, and it is the conservative reading of a
      // value this process did not write.
      const intended: SettlementTerminal = recorded === "failed"
        ? "failed"
        : "cancelled";
      reporter.info(
        `Run ${runId} was mid-${
          terminal === "cancelled" ? "cancellation" : "settlement"
        }; finalizing it.`,
      );
      // A lapsed cancel lock proves only that the canceller died. The run's
      // own process may still be in a body, so the locks go back only when
      // nothing holds the run's lease.
      const gone = await ownerIsGone(store, runId, actor, now);
      await finalizeCancelled(
        store,
        runId,
        actor,
        EMPTY_OUTCOME,
        now,
        intended,
        undefined,
        gone,
      );
      return settledResult(reporter, runId, intended, EMPTY_OUTCOME, gone);
    }
    // The CAS wrote — and returned — the record as it looked *before* the
    // transition. The owning process may have landed a write since: when its own
    // compare-and-swap loses to ours it re-applies the mutation onto our
    // cancelling record (see `./state/writer.ts`), so a target that had just
    // finished can settle `succeeded`, or the record can be marked `degraded`,
    // after our snapshot was taken. Re-read, so the walk decides on the newest
    // account of what ran rather than one that predates the transition. A run
    // that has vanished from the store leaves our own snapshot as the last word.
    const reread = await store.getRun(runId);
    const record = reread?.record ?? transitioned.record;

    // Resolve compensation targets by reference, and make `this.<param>.value`
    // available to their bodies (from the record's non-secret params, filtered
    // by `replayableParams` so a stored key naming a secret is ignored and
    // secrets re-resolve from the environment, exactly as a resume does).
    // Retain the seeded redactor so a compensation's failure message can't
    // leak a secret.
    const targets = discoverTargets(build);
    const params = discoverParameters(build);
    const redactor = new Redactor();
    await resolveParameters(
      params,
      replayableParams(record.params, params),
      readEnv,
      () => undefined,
      redactor,
    );
    for (const p of params.values()) {
      if (!p.secret_) continue;
      const value = p.stringValue_();
      if (value !== undefined && value !== "") redactor.add(value);
    }

    let outcome: CompensationOutcome = EMPTY_OUTCOME;
    const root = targets.get(record.rootTarget);
    if (root === undefined) {
      reporter.info(
        `cancel: build "${build.constructor.name}" has no target ` +
          `"${record.rootTarget}" — cancelling without compensations.`,
      );
    } else {
      // Honour the build's soft ordering edges (extraEdges + the lazy orderWith
      // provider), exactly as execute() does, so out-of-process cancellation
      // (zuke cancel / MCP / a timed-out wait) compensates in the same
      // reverse-execution order as an in-process cancel. These edges only affect
      // the compensation ORDER, so a failing provider (e.g. an unreachable
      // dependency-graph service during `zuke cancel`) degrades to the base
      // topological order — never abandoning the walk, which would strand the run
      // `cancelling` with its rollbacks never run (a re-cancel then skips them).
      let edges: OrderingEdge[] = [];
      try {
        edges = await resolveOrderingEdges(build, targets);
      } catch (error) {
        reporter.error(
          `cancel: ordering provider failed (${messageOf(error)}); ` +
            `compensating in base topological order.`,
        );
      }
      const { order, predecessors } = planGraph(root, edges);
      outcome = await runCompensations(order, record, {
        runId,
        plan: buildRunPlan(order, predecessors),
        signals: new Map(Object.entries(record.signals)),
        reporter,
        redactor,
        extra: resolveExtra(options.also, targets, record),
      });
    }

    // A run that was running has a process whose body may still be going: it
    // keeps the run's locks until it stops, and releases them itself. A
    // parked run, or one whose process is gone — the caller says so, or the
    // run's lease is free — has nobody else to. Decided on the status the
    // swap replaced: nothing moves a `cancelling` run back.
    const gone = transitioned.from === "suspended" ||
      options.ownerGone === true ||
      await ownerIsGone(store, runId, actor, now);
    await finalizeCancelled(
      store,
      runId,
      actor,
      outcome,
      now,
      terminal,
      options.expiredWait,
      gone,
    );
    reporter.info(`Run ${runId} ${verb} — ${compensationSummary(outcome)}.`);
    return settledResult(reporter, runId, terminal, outcome, gone);
  } finally {
    await cancelLock.release();
  }
}

/**
 * Whether no process is working on run `id`: its lease is free. Taken and
 * given straight back, since this is only the question.
 */
async function ownerIsGone(
  store: StateStore,
  id: string,
  actor: string,
  now: () => string,
): Promise<boolean> {
  const lease = await acquireLease(store, RUN_LEASE_PREFIX, id, actor, now);
  if (lease === null) return false;
  await lease.release();
  return true;
}

/** Resolve `also` target names to compensation steps (timeout `{target}` disposition). */
function resolveExtra(
  also: string[] | undefined,
  targets: Map<string, TargetBuilder>,
  record: RunRecord,
): CompensationStep[] {
  const steps: CompensationStep[] = [];
  for (const name of also ?? []) {
    const target = targets.get(name);
    if (target === undefined) continue;
    steps.push({
      compensation: target,
      forTarget: name,
      meta: record.targets[name]?.meta ?? {},
    });
  }
  return steps;
}

/**
 * Compare-and-swap the run from `running`/`suspended` to `cancelling`, and say
 * which of the two it moved from — the status the swap actually replaced, not
 * the one first read, which a resume or a park may have changed since. Returns
 * `"noop"` when the run has become terminal, or `"recover"` when it is already
 * `cancelling` — an interrupted cancellation the caller should finalize rather
 * than re-walk.
 */
async function transitionToCancelling(
  store: StateStore,
  id: string,
  initial: { record: RunRecord; version: string },
  now: () => string,
  terminal: SettlementTerminal,
): Promise<
  { record: RunRecord; version: string; from: RunStatus } | "noop" | "recover"
> {
  let record = initial.record;
  let version = initial.version;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (isTerminalRunStatus(record.status)) return "noop";
    if (record.status === "cancelling") return "recover";
    const next = structuredClone(record);
    next.status = "cancelling";
    // Written with the transition, not with the settlement, because the process
    // that finishes this may not be the one that started it: a canceller that
    // crashes leaves the record `cancelling`, and whoever recovers it reads this
    // to know whether an operator was cancelling or a sweep was failing an
    // abandoned run. `cancelled` stays unwritten so a record from before this
    // field existed, and an ordinary cancel, look identical.
    if (terminal !== "cancelled") next.intendedTerminal = terminal;
    next.updatedAt = now();
    const result = await store.putRun(next, version);
    if (result.ok) {
      return { record: next, version: result.version, from: record.status };
    }
    const fresh = await store.getRun(id);
    if (fresh === null) return "noop"; // vanished mid-cancel
    record = fresh.record;
    version = fresh.version;
  }
  throw new Error(
    `cancel: gave up cancelling ${id} after repeated conflicts.`,
  );
}

/**
 * CAS the run to `cancelled` and append the cancellation audit event. Throws if
 * it cannot land the write after {@link MAX_RETRIES} conflicts — surfacing a
 * store outage rather than silently leaving the run stuck `cancelling` (a
 * re-`cancel` then recovers it).
 */
async function finalizeCancelled(
  store: StateStore,
  id: string,
  actor: string,
  outcome: CompensationOutcome,
  now: () => string,
  terminal: SettlementTerminal,
  expiredWait: { target: string; message: string } | undefined,
  releaseLocks: boolean,
): Promise<void> {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const loaded = await store.getRun(id);
    if (loaded === null || isTerminalRunStatus(loaded.record.status)) return;
    const at = now();
    const next = structuredClone(loaded.record);
    next.status = terminal;
    next.updatedAt = at;
    // A run that has ended has no live waiter. Cancelling a *suspended* run
    // settles nothing by itself — the walk only visits targets a process was
    // running — so a gate would be left `waiting` on a terminal record, and
    // `zuke runs show` would print it as still parked on a deadline nobody is
    // watching. Runs after the compensation walk, which treats a `waiting`
    // target as unproven and unwinds it.
    settleUnreachedTargets(next, at, expiredWait);
    for (const event of compensationEvents(outcome.attempts, actor, at)) {
      next.events.push(event);
    }
    next.events.push(cancelEvent(actor, outcome, at));
    // A settled run holds nothing: the record drops its run-held locks, and
    // the store gets them back once the settlement has landed.
    delete next.locks;
    const result = await store.putRun(next, loaded.version);
    if (result.ok) {
      if (releaseLocks) await releaseRunLocks(store, loaded.record.locks);
      return;
    }
  }
  throw new Error(
    `cancel: gave up finalizing ${id} to cancelled after repeated conflicts.`,
  );
}

/** Build the audit event summarising a cancellation. Shared with the executor. */
export function cancelEvent(
  actor: string,
  outcome: CompensationOutcome,
  at: string,
  failedTarget?: string,
): RunEvent {
  const ran = outcome.compensated.length;
  const failed = outcome.failures.length;
  const walk = ran === 0 && failed === 0
    ? "no compensations"
    : `ran ${ran} compensation(s)` +
      (failed > 0 ? `, ${failed} failed` : "");
  // A cancellation a failed target asked for names it, so the trail tells it
  // apart from an operator's cancel without cross-reading the target rows.
  const detail = failedTarget === undefined
    ? walk
    : `${walk}; cancelled because ${failedTarget} failed`;
  return {
    at,
    tool: "cancel",
    actor,
    outcome: failed > 0 ? "error" : "ok",
    args: {},
    detail,
  };
}
