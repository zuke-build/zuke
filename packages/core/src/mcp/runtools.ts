// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The store-backed MCP tools: `list_runs`/`show_run`/`wait_run` (read-only,
 * exposed whenever a state store resolves) and `signal_run`/`resume_check`
 * (mutating, gated like the `run:` tools). They are thin wrappers over the
 * same durable surfaces the CLI uses — `StateStore.listRuns`/`getRun` and
 * `resumeRun`/`resumeCheck` — so a remote agent can query and advance runs it
 * did not start. Typed failures (a lost resume race, a lock conflict) come back
 * as structured JSON tool results rather than flattened strings.
 *
 * @module
 */

import { delay, messageOf } from "../internal.ts";
import type { Build } from "../build.ts";
import { cancelRun, OWNER_STOPPING } from "../cancel.ts";
import { AlreadyResumedError, resumeCheck, resumeRun } from "../resume.ts";
import { LockConflictError } from "../state/lock.ts";
import type { StateStore } from "../state/store.ts";
import {
  FORCED_OUTCOMES,
  isRunStatus,
  isTerminalRunStatus,
  RUN_STATUS_NAMES,
  type RunQuery,
  type RunSummary,
  toJsonValue,
  toSummary,
} from "../state/types.ts";
import { forceTarget } from "../force.ts";
import type { JsonValue } from "../target.ts";
import { AUDIT_RUN_ID } from "./audit.ts";
import { shownRunRecord } from "../state/record.ts";
import type { McpTool } from "./protocol.ts";

/** The time `wait_run` reads and waits on: real time, or a test's fake. */
export interface RunToolClock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Resolve after `ms` milliseconds. */
  sleep(ms: number): Promise<void>;
}

/** Real time. */
const REAL_CLOCK: RunToolClock = { now: () => Date.now(), sleep: delay };

/** How often `wait_run` re-reads the run it waits on, in milliseconds. */
const WAIT_POLL_MS = 1000;

/**
 * How long `wait_run` waits when the call names no limit, in seconds: under
 * the minute many MCP clients give a tool call before they give up on it.
 */
const WAIT_DEFAULT_SECONDS = 45;

/** The longest `wait_run` waits in one call, in seconds. */
const WAIT_MAX_SECONDS = 1800;

/**
 * How many `wait_run` calls one server holds open at once. Each is answered
 * beside the transport's queue and re-reads the store every second, so
 * without a bound a caller could hold any number of them; one past it is
 * refused at once as `at_capacity`.
 */
export const WAIT_MAX_CONCURRENT = 16;

/** The `wait_run` calls a server is holding open, shared by all of them. */
export interface WaitCount {
  /** How many are waiting now. */
  active: number;
}

/** What a run-state tool needs to reach the durable surfaces. */
export interface RunToolDeps {
  /** The resolved state store the tools read and write. */
  store: StateStore;
  /** The build, re-instantiated per run, for `signal_run`/`resume_check`. */
  build: Build;
  /** The actor to attribute a resume to (already resolved). */
  actor?: string;
  /** Reads an environment variable (secrets re-resolve from here on a resume). */
  readEnv: (name: string) => string | undefined;
  /** The clock `wait_run` uses; real time when absent. */
  clock?: RunToolClock;
  /** The server's open `wait_run` calls, bounded by `WAIT_MAX_CONCURRENT`. */
  waits: WaitCount;
  /** Aborts when the caller is gone; `wait_run` then stops waiting. */
  signal?: AbortSignal;
  /**
   * Authorize resuming a run whose root target is `targetName`, applying the
   * same allow-list and operator-token gates as a `run:` tool (a resume runs
   * that target's code). Returns a denial reason, or `null` when allowed.
   */
  authorize: (
    targetName: string,
    args: Record<string, unknown>,
    run?: RunSummary,
  ) => string | null;
}

/** A run-state tool's rendered result: JSON text plus the MCP error flag. */
export interface RunToolResult {
  /** The JSON (or message) text block returned to the client. */
  text: string;
  /** Whether the call is reported to the model as an error. */
  isError: boolean;
}

/** The read-only run-state tools, always exposed when a store resolves. */
const READ_TOOLS: readonly McpTool[] = [
  {
    name: "list_runs",
    description:
      "List persisted runs (newest first). Optional filters: status, target, since (ISO-8601), limit.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          description: `Filter by run status (${RUN_STATUS_NAMES.join(", ")}).`,
        },
        target: {
          type: "string",
          description: "Keep only runs whose graph contains this target.",
        },
        since: {
          type: "string",
          description: "Keep only runs created at/after this ISO-8601 time.",
        },
        limit: {
          type: "integer",
          description: "Return at most this many runs (the newest).",
        },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "show_run",
    description:
      "Show one run's full record: status, parameters, per-target progress, signals, and audit trail.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "The run id to show." },
      },
      required: ["runId"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "wait_run",
    description:
      "Wait until a run finishes (succeeded, failed or cancelled), or until " +
      "timeoutSeconds pass, and return its status. A suspended run is " +
      "waited on too: it goes on when what it waits for is met, whoever " +
      "resumes it. Call again to keep waiting.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "The run to wait on." },
        timeoutSeconds: {
          type: "integer",
          description:
            `How long to wait, in seconds: 0 checks once (default ${WAIT_DEFAULT_SECONDS}, at most ${WAIT_MAX_SECONDS}).`,
        },
      },
      required: ["runId"],
    },
    annotations: { readOnlyHint: true },
  },
];

/** The mutating run-state tools, exposed only when execution is enabled. */
const MUTATING_TOOLS: readonly McpTool[] = [
  {
    name: "signal_run",
    description:
      "Deliver an external signal to a suspended run and resume it (exactly-once).",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "The suspended run to resume." },
        signal: {
          type: "string",
          description: "The external signal name to deliver.",
        },
        data: { description: "The signal's JSON payload (optional)." },
        operatorToken: {
          type: "string",
          description:
            "Operator token, required if the run's target is protected.",
        },
      },
      required: ["runId"],
    },
    annotations: { title: "Signal run", destructiveHint: true },
  },
  {
    name: "resume_check",
    description:
      "Re-check suspended runs (predicate waits, timeouts). Omit runId to sweep all.",
    inputSchema: {
      type: "object",
      properties: {
        runId: {
          type: "string",
          description:
            "A single run to check; omit to sweep every suspended run.",
        },
        operatorToken: {
          type: "string",
          description: "Operator token, required for protected targets.",
        },
      },
    },
    annotations: { title: "Resume check", destructiveHint: true },
  },
  {
    name: "cancel_run",
    description:
      "Cancel a run and run its compensations (reverse order). Idempotent — a finished run is a no-op.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "The run to cancel." },
        operatorToken: {
          type: "string",
          description:
            "Operator token, required if the run's target is protected.",
        },
      },
      required: ["runId"],
    },
    annotations: { title: "Cancel run", destructiveHint: true },
  },
  {
    name: "force_target",
    description:
      "Settle one target of a run without running it: skipped (take the step " +
      "off the plan) or succeeded (a person did it by hand). Refused for a " +
      "target that already settled, or one the build declares unforceable.",
    inputSchema: {
      type: "object",
      properties: {
        runId: { type: "string", description: "The run to act on." },
        target: { type: "string", description: "The dotted target name." },
        outcome: {
          type: "string",
          enum: ["skipped", "succeeded"],
          description: "What the target settles to without running.",
        },
        reason: {
          type: "string",
          description: "Why — recorded on the run beside who forced it.",
        },
        operatorToken: {
          type: "string",
          description:
            "Operator token, required if the run's target is protected.",
        },
      },
      required: ["runId", "target", "outcome"],
    },
    annotations: { title: "Force target", destructiveHint: true },
  },
];

/**
 * The run-state tool definitions: the read tools always, plus the mutating ones
 * when `includeMutating` (i.e. execution is enabled).
 */
export function runStateToolDefs(includeMutating: boolean): McpTool[] {
  return includeMutating ? [...READ_TOOLS, ...MUTATING_TOOLS] : [...READ_TOOLS];
}

/** The name of every run-state tool, for dispatch and audit classification. */
export const RUN_STATE_TOOL_NAMES: readonly string[] = [
  ...READ_TOOLS,
  ...MUTATING_TOOLS,
].map((t) => t.name);

/**
 * Whether a JSON-RPC message is a `wait_run` call. It only reads the store and
 * may wait for minutes, so the transports handle it beside the calls they
 * otherwise take one at a time: in their queue it would hold up the very
 * `signal_run` or `resume_check` that finishes the run it waits on.
 */
export function isWaitCall(message: unknown): boolean {
  if (typeof message !== "object" || message === null) return false;
  if (!("method" in message) || message.method !== "tools/call") return false;
  if (!("params" in message)) return false;
  const params = message.params;
  return typeof params === "object" && params !== null && "name" in params &&
    params.name === "wait_run";
}

/** Whether `name` is one of the mutating run-state tools (audited, gated). */
export function isMutatingRunTool(name: string): boolean {
  return name === "signal_run" || name === "resume_check" ||
    name === "cancel_run" || name === "force_target";
}

/** Read an optional string argument, or `undefined` when absent/not a string. */
function stringArg(
  args: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

/** A positive-integer argument (a JSON number), or `undefined` when absent/invalid. */
function positiveIntArg(
  args: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = args[key];
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : undefined;
}

/** Render a value as a pretty-printed JSON tool result. */
function jsonResult(value: unknown, isError = false): RunToolResult {
  return { text: JSON.stringify(value, null, 2), isError };
}

/** Turn a typed failure into structured JSON content (never a flattened string). */
function structuredError(error: unknown, runId: string): RunToolResult {
  if (error instanceof AlreadyResumedError) {
    return jsonResult(
      {
        error: "already_resumed",
        runId: error.runId,
        by: error.by,
        at: error.at,
      },
      true,
    );
  }
  if (error instanceof LockConflictError) {
    return jsonResult(
      { error: "lock_conflict", holder: error.holder, guidance: error.message },
      true,
    );
  }
  const message = messageOf(error);
  return jsonResult({ error: "run_failed", runId, message }, true);
}

/**
 * Load run `runId` and apply the same allow-list / operator-token gate a `run:`
 * tool uses — every mutating run tool re-runs the run's target code (a resume,
 * a compensation), so all of them pass through here. Returns the structured
 * result to hand straight back (an unknown run, or a denial), or `null` when the
 * caller may proceed.
 */
async function runDenial(
  deps: RunToolDeps,
  args: Record<string, unknown>,
  runId: string,
): Promise<RunToolResult | null> {
  const loaded = await deps.store.getRun(runId);
  if (loaded === null) return jsonResult({ error: "no_run", runId }, true);
  // The run travels with the call: a policy asking "does this caller own it"
  // needs the record's initiator, which only this layer has loaded.
  const denied = deps.authorize(
    loaded.record.rootTarget,
    args,
    toSummary(loaded.record),
  );
  if (denied !== null) {
    return jsonResult({ error: "unauthorized", reason: denied, runId }, true);
  }
  return null;
}

/**
 * Dispatch a run-state tool call, or return `null` when `name` is not one. The
 * caller has already gated the mutating tools behind execution being enabled.
 */
export async function callRunStateTool(
  deps: RunToolDeps,
  name: string,
  args: Record<string, unknown>,
): Promise<RunToolResult | null> {
  if (name === "list_runs") return await listRuns(deps, args);
  if (name === "show_run") return await showRun(deps, args);
  if (name === "wait_run") return await waitRun(deps, args);
  if (name === "signal_run") return await signalRun(deps, args);
  if (name === "resume_check") return await resumeCheckTool(deps, args);
  if (name === "cancel_run") return await cancelRunTool(deps, args);
  if (name === "force_target") return await forceTargetTool(deps, args);
  return null;
}

/** `list_runs`: return the summary array (filtered), newest first. */
async function listRuns(
  deps: RunToolDeps,
  args: Record<string, unknown>,
): Promise<RunToolResult> {
  const query: RunQuery = {};
  const status = stringArg(args, "status");
  if (status !== undefined) {
    if (!isRunStatus(status)) {
      return jsonResult(
        { error: "invalid_status", status, allowed: RUN_STATUS_NAMES },
        true,
      );
    }
    query.status = status;
  }
  const target = stringArg(args, "target");
  if (target !== undefined) query.target = target;
  const since = stringArg(args, "since");
  if (since !== undefined) query.since = since;
  const limit = positiveIntArg(args, "limit");
  if (limit !== undefined) query.limit = limit;
  const runs = await deps.store.listRuns(query);
  // The audit trail rides on a run record, so it would otherwise surface here
  // as an ordinary run. Keep it out of the listing to match `show_run`.
  return jsonResult(runs.filter((run) => !isAuditRun(run.id)));
}

/**
 * Whether `runId` names the audit trail.
 *
 * Compared **case-insensitively**, which is the whole point: the filesystem
 * store maps an id straight to `<id>.json`, and `assertSafeId` permits capitals.
 * On a case-insensitive volume — macOS and Windows, two of the three supported
 * platforms — `MCP-AUDIT` therefore opens the very same file as `mcp-audit`, so
 * an exact-match guard would refuse the trail on Linux and serve it everywhere
 * else. A guard that holds on one platform is not a guard.
 */
function isAuditRun(runId: string): boolean {
  return runId.toLowerCase() === AUDIT_RUN_ID.toLowerCase();
}

/** `show_run`: return one run's full record, or a structured not-found. */
async function showRun(
  deps: RunToolDeps,
  args: Record<string, unknown>,
): Promise<RunToolResult> {
  const runId = stringArg(args, "runId");
  if (runId === undefined) {
    return jsonResult({ error: "missing_argument", argument: "runId" }, true);
  }
  // The audit trail records who called what through this very server. Handing
  // it back through an MCP tool would let the principals it audits read every
  // actor, argument, and denial reason in it — so it is operator-only, readable
  // on the host with `zuke runs show mcp-audit`, never over the wire.
  if (isAuditRun(runId)) {
    return jsonResult({ error: "not_readable", runId }, true);
  }
  const loaded = await deps.store.getRun(runId);
  if (loaded === null) return jsonResult({ error: "no_run", runId }, true);
  return jsonResult(shownRunRecord(loaded.record));
}

/**
 * `wait_run`: re-read a run until it reaches a terminal status or the time
 * limit passes, and return where it stands. It only reads, like `show_run`:
 * whatever moves the run on (a scheduler's `resume --check`, a signal, the
 * process executing it) does so elsewhere.
 */
async function waitRun(
  deps: RunToolDeps,
  args: Record<string, unknown>,
): Promise<RunToolResult> {
  const runId = stringArg(args, "runId");
  if (runId === undefined) {
    return jsonResult({ error: "missing_argument", argument: "runId" }, true);
  }
  if (isAuditRun(runId)) {
    return jsonResult({ error: "not_readable", runId }, true);
  }
  const limit = args.timeoutSeconds ?? WAIT_DEFAULT_SECONDS;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 0) {
    return jsonResult(
      { error: "invalid_argument", argument: "timeoutSeconds" },
      true,
    );
  }
  const { waits } = deps;
  if (waits.active >= WAIT_MAX_CONCURRENT) {
    return jsonResult({
      error: "at_capacity",
      limit: WAIT_MAX_CONCURRENT,
      note: "Too many waits are open on this server. Try again shortly, " +
        "or use show_run to check the run once.",
    }, true);
  }
  waits.active++;
  try {
    return await pollRun(deps, runId, Math.min(limit, WAIT_MAX_SECONDS));
  } finally {
    waits.active--;
  }
}

/**
 * Re-read `runId` every second until it is terminal, `seconds` pass, or the
 * caller is gone (`deps.signal` aborts).
 */
async function pollRun(
  deps: RunToolDeps,
  runId: string,
  seconds: number,
): Promise<RunToolResult> {
  const { signal } = deps;
  const clock = deps.clock ?? REAL_CLOCK;
  const until = clock.now() + seconds * 1000;
  let stop = (): void => {};
  const stopped = new Promise<void>((done) => (stop = done));
  signal?.addEventListener("abort", stop, { once: true });
  try {
    for (;;) {
      const loaded = await deps.store.getRun(runId);
      if (loaded === null) return jsonResult({ error: "no_run", runId }, true);
      const status = loaded.record.status;
      const finished = isTerminalRunStatus(status);
      const left = until - clock.now();
      const gone = signal?.aborted === true;
      if (finished || left <= 0 || gone) {
        return jsonResult({
          runId,
          status,
          finished,
          ...(finished ? {} : {
            note: gone
              ? `Stopped waiting while ${status}: the caller is gone.`
              : `Still ${status} after ${seconds} s. Call wait_run again ` +
                "to keep waiting, or show_run to see what it waits on.",
          }),
        });
      }
      await Promise.race([clock.sleep(Math.min(WAIT_POLL_MS, left)), stopped]);
    }
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/** `signal_run`: deliver a signal and resume the run, exactly once. */
async function signalRun(
  deps: RunToolDeps,
  args: Record<string, unknown>,
): Promise<RunToolResult> {
  const runId = stringArg(args, "runId");
  if (runId === undefined) {
    return jsonResult({ error: "missing_argument", argument: "runId" }, true);
  }
  const denied = await runDenial(deps, args, runId);
  if (denied !== null) return denied;
  const data: JsonValue | undefined = "data" in args
    ? toJsonValue(args.data ?? null)
    : undefined;
  try {
    const result = await resumeRun(deps.build, {
      runId,
      signal: stringArg(args, "signal"),
      data,
      stateStore: deps.store,
      actor: deps.actor,
      readEnv: deps.readEnv,
      silent: true,
    });
    if (result.ok) {
      return jsonResult({
        ok: true,
        runId,
        suspended: result.suspended === true,
        executed: result.executed,
      });
    }
    return structuredError(result.error, runId);
  } catch (error) {
    return structuredError(error, runId);
  }
}

/** `resume_check`: re-check one or all suspended runs the caller may resume. */
async function resumeCheckTool(
  deps: RunToolDeps,
  args: Record<string, unknown>,
): Promise<RunToolResult> {
  const runId = stringArg(args, "runId");
  // Resolve the candidate runs, then keep only those the caller is authorised to
  // resume (same allow-list/operator-token gate as a run). A single-id request
  // that is denied errors; a sweep silently skips runs it may not touch.
  let candidates: string[];
  if (runId !== undefined) {
    const denied = await runDenial(deps, args, runId);
    if (denied !== null) return denied;
    candidates = [runId];
  } else {
    const suspended = await deps.store.listRuns({ status: "suspended" });
    candidates = suspended
      .filter((s) => deps.authorize(s.rootTarget, args) === null)
      .map((s) => s.id);
  }
  let checked = 0;
  let failed = 0;
  for (const id of candidates) {
    try {
      const result = await resumeCheck(deps.build, {
        runId: id,
        stateStore: deps.store,
        actor: deps.actor,
        readEnv: deps.readEnv,
        silent: true,
      });
      checked += result.checked;
      failed += result.failed;
    } catch (error) {
      return structuredError(error, id);
    }
  }
  return jsonResult({ ok: failed === 0, checked, failed });
}

/** `force_target`: settle one target without running it, exactly like `zuke force`. */
async function forceTargetTool(
  deps: RunToolDeps,
  args: Record<string, unknown>,
): Promise<RunToolResult> {
  const runId = stringArg(args, "runId");
  if (runId === undefined) {
    return jsonResult({ error: "missing_argument", argument: "runId" }, true);
  }
  const target = stringArg(args, "target");
  if (target === undefined) {
    return jsonResult({ error: "missing_argument", argument: "target" }, true);
  }
  const outcome = FORCED_OUTCOMES.find((o) => o === stringArg(args, "outcome"));
  if (outcome === undefined) {
    return jsonResult(
      { error: "invalid_outcome", allowed: FORCED_OUTCOMES },
      true,
    );
  }
  const denied = await runDenial(deps, args, runId);
  if (denied !== null) return denied;
  const reason = stringArg(args, "reason");
  try {
    const result = await forceTarget(deps.build, {
      runId,
      target,
      outcome,
      ...(reason === undefined ? {} : { reason }),
      stateStore: deps.store,
      actor: deps.actor,
      readEnv: deps.readEnv,
    });
    return jsonResult({
      ok: result.ok,
      runId,
      target,
      ...(result.denial === undefined ? {} : { error: result.denial }),
      message: result.message,
    }, !result.ok);
  } catch (error) {
    return structuredError(error, runId);
  }
}

/** `cancel_run`: cancel a run and run its compensations, exactly like `zuke cancel`. */
async function cancelRunTool(
  deps: RunToolDeps,
  args: Record<string, unknown>,
): Promise<RunToolResult> {
  const runId = stringArg(args, "runId");
  if (runId === undefined) {
    return jsonResult({ error: "missing_argument", argument: "runId" }, true);
  }
  const denied = await runDenial(deps, args, runId);
  if (denied !== null) return denied;
  try {
    const result = await cancelRun(deps.build, {
      runId,
      stateStore: deps.store,
      actor: deps.actor,
      readEnv: deps.readEnv,
      silent: true,
    });
    return jsonResult({
      ok: result.failures.length === 0,
      runId,
      status: result.status,
      noop: result.noop,
      compensated: result.compensated,
      failures: result.failures,
      ...(result.ownerStopping ? { note: OWNER_STOPPING } : {}),
    });
  } catch (error) {
    return structuredError(error, runId);
  }
}
