// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The store-backed MCP run tools driven end-to-end: `list_runs` filters,
 * `show_run`'s full record, and `signal_run`/`resume_check`/`cancel_run`
 * advancing **real suspended runs** (created by `execute` suspending at a
 * `waitsFor` gate). Typed failures — a lost resume race, a lock conflict, a
 * failing resumed target, a store fault mid-operation — must come back as
 * structured JSON tool results the client can act on, never as flattened
 * strings or transport crashes.
 *
 * @module
 */

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import { Build, discoverTargets } from "../src/build.ts";
import { target, type TargetBuilder } from "../src/target.ts";
import { execute } from "../src/executor.ts";
import { externalSignal } from "../src/wait.ts";
import { McpServer } from "../src/mcp/server.ts";
import {
  callRunStateTool,
  type RunToolClock,
  type RunToolDeps,
  WAIT_MAX_CONCURRENT,
  type WaitCount,
} from "../src/mcp/runtools.ts";
import { acquireLease, RUN_LEASE_PREFIX } from "../src/state/run_lease.ts";
import { LockConflictError } from "../src/state/lock.ts";
import type { StateStore } from "../src/state/store.ts";
import type { RunRecord } from "../src/state/types.ts";
import { recorder, runRecord } from "../../../tests/_fakes.ts";
import { withTempStore as withStore } from "../../../tests/_store.ts";
import { type ToolReply, toolReply } from "../../../tests/_mcp.ts";

/** A JSON-RPC request with id 1. */
function req(method: string, params?: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) };
}

/** Call a tool through the server and return its text block. */
async function call(
  server: McpServer,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolReply> {
  return toolReply(
    await server.handleMessage(req("tools/call", { name, arguments: args })),
  );
}

/** Execute `root` until it suspends at its gate, returning the run id. */
async function suspend(
  build: Build,
  root: TargetBuilder,
  store: StateStore,
): Promise<string> {
  const result = await execute(build, root, {
    silent: true,
    stateStore: store,
    readEnv: () => undefined,
  });
  if (result.suspended !== true || result.runId === undefined) {
    throw new Error("fixture did not suspend");
  }
  return result.runId;
}

/** A pipeline suspending at an `approved` gate, recording the signal payload. */
function makePipeline(): {
  build: Build;
  root: TargetBuilder;
  seen: unknown[];
} {
  const seen: unknown[] = [];
  class Pipeline extends Build {
    gate = target().description("Gate")
      .waitsFor((s) => s.on(externalSignal("approved")));
    promote = target().dependsOn(this.gate).executes((ctx) => {
      seen.push(ctx.signals.get("approved")?.data ?? null);
      console.log("promoting");
    });
  }
  const build = new Pipeline();
  discoverTargets(build);
  return { build, root: build.promote, seen };
}

/** Persist a run record directly (for filter tests), returning its id. */
async function seedRun(
  store: StateStore,
  id: string,
  rootTarget: string,
  status: "suspended" | "failed" | "running" | "succeeded",
  createdAt: string,
): Promise<string> {
  const record = runRecord({
    id,
    build: "Pipeline",
    rootTarget,
    status,
    actor: "someone",
    createdAt,
    updatedAt: createdAt,
    graph: [{ name: rootTarget, dependsOn: [] }],
    targets: { [rootTarget]: { status: "waiting", meta: {} } },
  });
  const put = await store.putRun(record, null);
  if (!put.ok) throw new Error("failed to seed run");
  return id;
}

test("list_runs filters by status, target, and since; an unknown status is refused", async () => {
  await withStore(async (store) => {
    const { build } = makePipeline();
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    await seedRun(
      store,
      "run-old",
      "deploy",
      "suspended",
      "2026-01-01T00:00:00.000Z",
    );
    await seedRun(
      store,
      "run-new",
      "promote",
      "failed",
      "2026-06-01T00:00:00.000Z",
    );

    const byStatus = await call(server, "list_runs", { status: "failed" });
    assertEquals(byStatus.isError, false);
    assertEquals(JSON.parse(byStatus.text).map((r: { id: string }) => r.id), [
      "run-new",
    ]);

    const byTarget = await call(server, "list_runs", { target: "deploy" });
    assertEquals(JSON.parse(byTarget.text).map((r: { id: string }) => r.id), [
      "run-old",
    ]);

    const since = await call(server, "list_runs", {
      since: "2026-03-01T00:00:00.000Z",
    });
    assertEquals(JSON.parse(since.text).map((r: { id: string }) => r.id), [
      "run-new",
    ]);

    // An unknown status is a structured refusal naming the allowed values.
    const bad = await call(server, "list_runs", { status: "bogus" });
    assertEquals(bad.isError, true);
    const body = JSON.parse(bad.text);
    assertEquals(body.error, "invalid_status");
    assertEquals(body.status, "bogus");
    assertEquals(body.allowed.includes("suspended"), true);
  });
});

test("show_run returns the full record; a missing runId is a structured error", async () => {
  await withStore(async (store) => {
    const { build } = makePipeline();
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    await seedRun(
      store,
      "run-a",
      "promote",
      "suspended",
      "2026-01-01T00:00:00.000Z",
    );

    const shown = await call(server, "show_run", { runId: "run-a" });
    assertEquals(shown.isError, false);
    const record = JSON.parse(shown.text);
    assertEquals(record.id, "run-a");
    assertEquals(record.rootTarget, "promote");
    assertEquals(record.status, "suspended");
    assertEquals(record.targets.promote.status, "waiting");

    // Each tool taking runId reports the missing argument the same way.
    for (const tool of ["show_run", "signal_run", "cancel_run"]) {
      const missing = await call(server, tool);
      assertEquals(missing.isError, true, `${tool} did not error`);
      const body = JSON.parse(missing.text);
      assertEquals(body.error, "missing_argument");
      assertEquals(body.argument, "runId");
    }
  });
});

test("signal_run delivers the payload and resumes the run to completion", async () => {
  await withStore(async (store) => {
    const { build, root, seen } = makePipeline();
    const log = recorder();
    const server = new McpServer(build, {
      allowRun: true,
      stateStore: store,
      actor: "op",
      log,
    });
    const runId = await suspend(build, root, store);

    const result = await call(server, "signal_run", {
      runId,
      signal: "approved",
      data: { by: "qa" },
    });
    assertEquals(result.isError, false);
    const body = JSON.parse(result.text);
    assertEquals(body.ok, true);
    assertEquals(body.runId, runId);
    assertEquals(body.suspended, false);
    assertEquals(body.executed.includes("promote"), true);
    // The resumed target saw the delivered payload…
    assertEquals(seen, [{ by: "qa" }]);
    // …and the durable record settled.
    const loaded = await store.getRun(runId);
    assertEquals(loaded?.record.status, "succeeded");
    // The resumed body's output went to the server's log, not the result.
    assertEquals(result.text.includes("promoting"), false);
    assertEquals(log.text().includes("promoting"), true);
  });
});

test("signal_run with no satisfying signal re-suspends and reports it", async () => {
  await withStore(async (store) => {
    const { build, root, seen } = makePipeline();
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    const runId = await suspend(build, root, store);

    // No signal delivered: the gate stays unsatisfied and the run parks again.
    const result = await call(server, "signal_run", { runId });
    assertEquals(result.isError, false);
    const body = JSON.parse(result.text);
    assertEquals(body.ok, true);
    assertEquals(body.suspended, true);
    assertEquals(seen, []);
    assertEquals((await store.getRun(runId))?.record.status, "suspended");
  });
});

test("a lost resume race is a structured already_resumed, not a crash", async () => {
  await withStore(async (store) => {
    const { build, root } = makePipeline();
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    const runId = await suspend(build, root, store);

    // A rival process holds the run's lease, so this resumer must lose.
    const lease = await acquireLease(
      store,
      RUN_LEASE_PREFIX,
      runId,
      "rival",
      () => new Date().toISOString(),
    );
    if (lease === null) throw new Error("fixture could not take the lease");
    try {
      const result = await call(server, "signal_run", {
        runId,
        signal: "approved",
      });
      assertEquals(result.isError, true);
      const body = JSON.parse(result.text);
      assertEquals(body.error, "already_resumed");
      assertEquals(body.runId, runId);
      // Who has it, and since when, are part of the structured answer.
      assertEquals(typeof body.by, "string");
      assertEquals(typeof body.at, "string");
    } finally {
      await lease.release();
    }
  });
});

test("a lock conflict in the resumed run surfaces as structured lock_conflict", async () => {
  await withStore(async (store) => {
    const seenHolder = {
      actor: "rival",
      runId: "run-elsewhere",
      since: "2026-01-01T00:00:00.000Z",
    };
    class Locked extends Build {
      gate = target().waitsFor((s) => s.on(externalSignal("approved")));
      promote = target().dependsOn(this.gate).executes(() => {
        throw new LockConflictError(
          seenHolder,
          "deploy lock is held by rival — cancel run-elsewhere to release it",
        );
      });
    }
    const build = new Locked();
    discoverTargets(build);
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    const runId = await suspend(build, build.promote, store);

    const result = await call(server, "signal_run", {
      runId,
      signal: "approved",
    });
    assertEquals(result.isError, true);
    const body = JSON.parse(result.text);
    assertEquals(body.error, "lock_conflict");
    assertEquals(body.holder, seenHolder);
    assertStringIncludes(body.guidance, "cancel run-elsewhere");
  });
});

test("a failing resumed target is a structured run_failed with the message", async () => {
  await withStore(async (store) => {
    class Failing extends Build {
      gate = target().waitsFor((s) => s.on(externalSignal("approved")));
      promote = target().dependsOn(this.gate).executes(() => {
        throw new Error("promotion exploded");
      });
    }
    const build = new Failing();
    discoverTargets(build);
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    const runId = await suspend(build, build.promote, store);

    const result = await call(server, "signal_run", {
      runId,
      signal: "approved",
    });
    assertEquals(result.isError, true);
    const body = JSON.parse(result.text);
    assertEquals(body.error, "run_failed");
    assertEquals(body.runId, runId);
    assertStringIncludes(body.message, "promotion exploded");
  });
});

test("resume_check re-checks one run, and a sweep covers every authorized run", async () => {
  await withStore(async (store) => {
    const { build, root } = makePipeline();
    const server = new McpServer(build, {
      allowRun: true,
      stateStore: store,
      actor: "op",
    });
    const runId = await suspend(build, root, store);

    // A single-run check: the signal gate is unsatisfied, so it re-suspends —
    // checked but not failed.
    const single = await call(server, "resume_check", { runId });
    assertEquals(single.isError, false);
    assertEquals(JSON.parse(single.text), { ok: true, checked: 1, failed: 0 });
    assertEquals((await store.getRun(runId))?.record.status, "suspended");

    // A sweep (no runId) finds and checks the same suspended run.
    const sweep = await call(server, "resume_check");
    assertEquals(sweep.isError, false);
    assertEquals(JSON.parse(sweep.text), { ok: true, checked: 1, failed: 0 });

    // A single-run check of a missing run is a structured no_run.
    const missing = await call(server, "resume_check", { runId: "nope" });
    assertEquals(missing.isError, true);
    assertEquals(JSON.parse(missing.text).error, "no_run");
  });
});

test("a resume_check failure on one run is reported as structured run_failed", async () => {
  await withStore(async (store) => {
    const { build, root } = makePipeline();
    const runId = await suspend(build, root, store);
    // A dependency failure inside the check itself (here: the environment
    // backend erroring mid-sweep) must come back as a structured per-run
    // failure naming the run, not reject the whole tool call. Thrown as a
    // bare string, so even a non-Error failure is rendered readably.
    const deps: RunToolDeps = {
      store,
      build,
      actor: "op",
      readEnv: () => {
        throw "env backend offline";
      },
      authorize: () => null,
      waits: { active: 0 },
    };
    const result = await callRunStateTool(deps, "resume_check", { runId });
    assertEquals(result?.isError, true);
    const body = JSON.parse(result?.text ?? "{}");
    assertEquals(body.error, "run_failed");
    assertEquals(body.runId, runId);
    assertStringIncludes(body.message, "env backend offline");
  });
});

/** Delegates to a real store, but `getRun` fails after the first read. */
class FlakyStore implements StateStore {
  #reads = 0;
  private readonly inner: StateStore;

  constructor(inner: StateStore) {
    this.inner = inner;
  }
  getRun(id: string): ReturnType<StateStore["getRun"]> {
    this.#reads += 1;
    if (this.#reads > 1) {
      return Promise.reject(new Error("state backend offline"));
    }
    return this.inner.getRun(id);
  }
  putRun(
    record: RunRecord,
    expectedVersion: string | null,
  ): ReturnType<StateStore["putRun"]> {
    return this.inner.putRun(record, expectedVersion);
  }
  listRuns(
    query: Parameters<StateStore["listRuns"]>[0],
  ): ReturnType<StateStore["listRuns"]> {
    return this.inner.listRuns(query);
  }
  deleteRun(id: string): Promise<void> {
    return this.inner.deleteRun(id);
  }
  acquireLock(
    key: string,
    holder: Parameters<StateStore["acquireLock"]>[1],
    ttlMs: number,
  ): ReturnType<StateStore["acquireLock"]> {
    return this.inner.acquireLock(key, holder, ttlMs);
  }
  renewLock(key: string, token: string, ttlMs: number): Promise<boolean> {
    return this.inner.renewLock(key, token, ttlMs);
  }
  releaseLock(key: string, token: string): Promise<void> {
    return this.inner.releaseLock(key, token);
  }
}

test("a store fault mid-cancel is a structured run_failed, not a crash", async () => {
  await withStore(async (inner) => {
    const { build } = makePipeline();
    await seedRun(
      inner,
      "run-x",
      "promote",
      "suspended",
      "2026-01-01T00:00:00.000Z",
    );
    // The tool's own pre-check read succeeds; the store then dies underneath
    // cancelRun. The caller still gets structured JSON naming the run.
    const flaky = new FlakyStore(inner);
    const server = new McpServer(build, { allowRun: true, stateStore: flaky });
    const result = await call(server, "cancel_run", { runId: "run-x" });
    assertEquals(result.isError, true);
    const body = JSON.parse(result.text);
    assertEquals(body.error, "run_failed");
    assertEquals(body.runId, "run-x");
    assertStringIncludes(body.message, "state backend offline");
  });
});

test("cancel_run on a run another process is executing says that process runs the cleanup", async () => {
  await withStore(async (store) => {
    const { build } = makePipeline();
    await seedRun(
      store,
      "run-live",
      "promote",
      "running",
      "2026-01-01T00:00:00.000Z",
    );
    // The process executing the run holds its lease.
    const lease = await acquireLease(
      store,
      RUN_LEASE_PREFIX,
      "run-live",
      "owner",
      () => new Date().toISOString(),
    );
    if (lease === null) throw new Error("fixture could not take the lease");
    try {
      const server = new McpServer(build, {
        allowRun: true,
        stateStore: store,
      });
      const body = JSON.parse(
        (await call(server, "cancel_run", { runId: "run-live" })).text,
      );
      assertEquals(body.status, "cancelled");
      assertStringIncludes(body.note, "Another process is executing this run");
    } finally {
      await lease.release();
    }
  });
});

test("cancel_run on a run nobody is executing carries no such note", async () => {
  await withStore(async (store) => {
    const { build } = makePipeline();
    await seedRun(
      store,
      "run-parked",
      "promote",
      "suspended",
      "2026-01-01T00:00:00.000Z",
    );
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    const body = JSON.parse(
      (await call(server, "cancel_run", { runId: "run-parked" })).text,
    );
    assertEquals(body.status, "cancelled");
    assertEquals("note" in body, false);
  });
});

test("signal_run accepts an explicit null payload and still resumes", async () => {
  await withStore(async (store) => {
    const { build, root, seen } = makePipeline();
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    const runId = await suspend(build, root, store);
    // A JSON `data: null` is accepted (not rejected as a malformed payload).
    // `resumeRun` then normalises a nullish payload to the default `{}`, so
    // that is what the resumed target observes.
    const result = await call(server, "signal_run", {
      runId,
      signal: "approved",
      data: null,
    });
    assertEquals(result.isError, false);
    assertEquals(JSON.parse(result.text).ok, true);
    assertEquals(seen, [{}]);
    assertEquals((await store.getRun(runId))?.record.status, "succeeded");
  });
});

test("show_run masks run-held lock tokens", async () => {
  await withStore(async (store) => {
    const { build } = makePipeline();
    const server = new McpServer(build, { allowRun: true, stateStore: store });
    const record = runRecord({
      id: "run-l",
      build: "Pipeline",
      rootTarget: "promote",
      status: "suspended",
      graph: [{ name: "promote", dependsOn: [] }],
      targets: { promote: { status: "waiting", meta: {} } },
      locks: [{
        key: "k",
        token: "s3cr3t-token",
        ttlMs: 60_000,
        target: "promote",
      }],
    });
    const put = await store.putRun(record, null);
    assertEquals(put.ok, true);
    const shown = await call(server, "show_run", { runId: "run-l" });
    assertEquals(shown.isError, false);
    assertEquals(shown.text.includes("s3cr3t-token"), false);
    assertEquals(JSON.parse(shown.text).locks[0].key, "k");
  });
});

test("signal_run keeps the resumed body's output off the console", async () => {
  await withStore(async (store) => {
    class Pipeline extends Build {
      gate = target().waitsFor((s) => s.on(externalSignal("approved")));
      promote = target().dependsOn(this.gate).executes(() => {
        console.log("resumed body output");
      });
    }
    const build = new Pipeline();
    discoverTargets(build);
    const log = recorder();
    const server = new McpServer(build, {
      allowRun: true,
      stateStore: store,
      log,
    });
    const runId = await suspend(build, build.promote, store);
    const printed: string[] = [];
    const original = console.log;
    console.log = (...data: unknown[]) => void printed.push(data.join(" "));
    try {
      const result = await call(server, "signal_run", {
        runId,
        signal: "approved",
      });
      assertEquals(JSON.parse(result.text).ok, true);
    } finally {
      console.log = original;
    }
    // Over stdio the console is the protocol channel: the body's line went to
    // the server's log instead.
    assertEquals(printed.includes("resumed body output"), false);
    assertStringIncludes(log.text(), "resumed body output");
  });
});

/**
 * A fake clock: `sleep` records its duration in `slept`, advances `now`, then
 * calls `onSleep` with how many sleeps there have been so far.
 */
function fakeClock(
  onSleep: (sleeps: number) => Promise<void> = () => Promise.resolve(),
): {
  clock: RunToolClock;
  slept: number[];
} {
  let now = 0;
  const slept: number[] = [];
  return {
    slept,
    clock: {
      now: () => now,
      sleep: async (ms) => {
        slept.push(ms);
        now += ms;
        await onSleep(slept.length);
      },
    },
  };
}

/** Run-tool deps over `store`, allowing everything, on `clock`. */
function waitDeps(
  build: Build,
  store: StateStore,
  clock: RunToolClock,
  waits: WaitCount = { active: 0 },
): RunToolDeps {
  return {
    store,
    build,
    readEnv: () => undefined,
    authorize: () => null,
    clock,
    waits,
  };
}

test("a run: tool whose run suspends says it has not finished, not that it succeeded", async () => {
  await withStore(async (store, dir) => {
    const { build } = makePipeline();
    const server = new McpServer(build, {
      allowRun: true,
      stateStore: store,
      // The run resolves its own store from the environment: the same one.
      readEnv: (name) => name === "ZUKE_STATE_DIR" ? `${dir}/runs` : undefined,
    });
    const result = await call(server, "run:promote");
    assertEquals(result.isError, false);
    assertEquals(result.text.includes("succeeded"), false);
    const runId = /Run (\S+) suspended/.exec(result.text)?.[1] ?? "?";
    assertEquals((await store.getRun(runId))?.record.status, "suspended");
    assertStringIncludes(
      result.text,
      `⏸ promote has not finished: run ${runId} is suspended`,
    );
    assertStringIncludes(result.text, "wait_run");
  });
});

test("wait_run waits while a run is suspended and returns once another caller finishes it", async () => {
  await withStore(async (store) => {
    const { build, root } = makePipeline();
    const runId = await suspend(build, root, store);
    const resumer = waitDeps(build, store, fakeClock().clock);
    const { clock, slept } = fakeClock(async (sleeps) => {
      // Elsewhere, after the third poll, the approval arrives.
      if (sleeps === 3) {
        await callRunStateTool(resumer, "signal_run", {
          runId,
          signal: "approved",
        });
      }
    });
    const result = await callRunStateTool(
      waitDeps(build, store, clock),
      "wait_run",
      { runId },
    );
    assertEquals(result?.isError, false);
    assertEquals(JSON.parse(result?.text ?? "{}"), {
      runId,
      status: "succeeded",
      finished: true,
    });
    assertEquals(slept, [1000, 1000, 1000]);
  });
});

test("wait_run holds a bounded number of waits open, and frees a slot when one ends", async () => {
  await withStore(async (store) => {
    const { build, root } = makePipeline();
    const runId = await suspend(build, root, store);
    const waits: WaitCount = { active: 0 };
    let open = () => {};
    const gate = new Promise<void>((done) => (open = done));
    // Each wait parks in its first sleep until the gate opens.
    const parked = () =>
      waitDeps(build, store, fakeClock(() => gate).clock, waits);
    const held = Array.from(
      { length: WAIT_MAX_CONCURRENT },
      () =>
        callRunStateTool(parked(), "wait_run", { runId, timeoutSeconds: 1 }),
    );
    await Promise.resolve();
    assertEquals(waits.active, WAIT_MAX_CONCURRENT);
    const refused = await callRunStateTool(parked(), "wait_run", { runId });
    assertEquals(refused?.isError, true);
    const body = JSON.parse(refused?.text ?? "{}");
    assertEquals(body.error, "at_capacity");
    assertEquals(body.limit, WAIT_MAX_CONCURRENT);
    assertEquals(waits.active, WAIT_MAX_CONCURRENT);
    open();
    for (const result of await Promise.all(held)) {
      assertEquals(result?.isError, false);
    }
    assertEquals(waits.active, 0);
    // A slot is also given back when the wait throws part-way.
    const failing = fakeClock(() => Promise.reject(new Error("clock failed")));
    await assertRejects(() =>
      callRunStateTool(
        waitDeps(build, store, failing.clock, waits),
        "wait_run",
        { runId },
      )
    );
    assertEquals(waits.active, 0);
    const again = await callRunStateTool(
      waitDeps(build, store, fakeClock().clock, waits),
      "wait_run",
      { runId, timeoutSeconds: 0 },
    );
    assertEquals(again?.isError, false);
  });
});

test("wait_run stops waiting, mid-sleep, once the caller is gone", async () => {
  await withStore(async (store) => {
    const { build, root } = makePipeline();
    const runId = await suspend(build, root, store);
    const caller = new AbortController();
    const waits: WaitCount = { active: 0 };
    // The sleep never ends on its own: only the abort can end the wait.
    const { clock } = fakeClock(() => {
      caller.abort();
      return new Promise<void>(() => {});
    });
    const result = await callRunStateTool(
      { ...waitDeps(build, store, clock, waits), signal: caller.signal },
      "wait_run",
      { runId, timeoutSeconds: 1800 },
    );
    assertEquals(result?.isError, false);
    assertEquals(JSON.parse(result?.text ?? "{}"), {
      runId,
      status: "suspended",
      finished: false,
      note: "Stopped waiting while suspended: the caller is gone.",
    });
    assertEquals(waits.active, 0);
  });
});

test("wait_run gives up at its limit, capped, and says how to keep waiting", async () => {
  await withStore(async (store) => {
    const { build, root } = makePipeline();
    const runId = await suspend(build, root, store);
    const total = async (args: Record<string, unknown>) => {
      const { clock, slept } = fakeClock();
      const result = await callRunStateTool(
        waitDeps(build, store, clock),
        "wait_run",
        { runId, ...args },
      );
      return {
        body: JSON.parse(result?.text ?? "{}"),
        waited: slept.reduce((a, b) => a + b, 0),
      };
    };
    const byDefault = await total({});
    assertEquals(byDefault.waited, 45_000);
    assertEquals(byDefault.body.status, "suspended");
    assertEquals(byDefault.body.finished, false);
    assertStringIncludes(
      byDefault.body.note,
      "Still suspended after 45 s. Call wait_run again",
    );
    assertEquals((await total({ timeoutSeconds: 86_400 })).waited, 1_800_000);
    // Zero checks once and returns.
    const once = await total({ timeoutSeconds: 0 });
    assertEquals(once.waited, 0);
    assertEquals(once.body.finished, false);
    for (const bad of [2.5, -1, "60"]) {
      const refused = await callRunStateTool(
        waitDeps(build, store, fakeClock().clock),
        "wait_run",
        {
          runId,
          timeoutSeconds: bad,
        },
      );
      assertEquals(refused?.isError, true, String(bad));
      assertEquals(JSON.parse(refused?.text ?? "{}"), {
        error: "invalid_argument",
        argument: "timeoutSeconds",
      });
    }
  });
});

test("the server takes a wait_run out of its queue only when it has a store to wait on", async () => {
  await withStore((store) => {
    const { build } = makePipeline();
    const wait = req("tools/call", {
      name: "wait_run",
      arguments: { runId: "r" },
    });
    assertEquals(
      new McpServer(build, { stateStore: store }).unqueued(wait),
      true,
    );
    assertEquals(new McpServer(build).unqueued(wait), false);
    const show = req("tools/call", {
      name: "show_run",
      arguments: { runId: "r" },
    });
    assertEquals(
      new McpServer(build, { stateStore: store }).unqueued(show),
      false,
    );
    for (
      const other of [
        null,
        "wait_run",
        { method: "tools/call" },
        { method: "tools/call", params: null },
        req("tools/list"),
      ]
    ) {
      assertEquals(
        new McpServer(build, { stateStore: store }).unqueued(other),
        false,
      );
    }
    return Promise.resolve();
  });
});

test("a server with no store says a run suspended without pointing to a wait_run it lacks", async () => {
  await withStore(async (_store, dir) => {
    const { build } = makePipeline();
    const server = new McpServer(build, {
      allowRun: true,
      readEnv: (name) => name === "ZUKE_STATE_DIR" ? `${dir}/runs` : undefined,
    });
    const result = await call(server, "run:promote");
    assertStringIncludes(result.text, "⏸ promote has not finished");
    assertEquals(result.text.includes("wait_run"), false);
    assertEquals(result.text.includes("succeeded"), false);
  });
});

test("wait_run returns a finished run at once, and refuses a missing, unknown or audit run", async () => {
  await withStore(async (store) => {
    const { build } = makePipeline();
    await seedRun(
      store,
      "run-done",
      "promote",
      "failed",
      "2026-01-01T00:00:00.000Z",
    );
    const { clock, slept } = fakeClock();
    const deps = waitDeps(build, store, clock);
    const done = await callRunStateTool(deps, "wait_run", {
      runId: "run-done",
    });
    assertEquals(JSON.parse(done?.text ?? "{}"), {
      runId: "run-done",
      status: "failed",
      finished: true,
    });
    assertEquals(slept, []);
    for (
      const [args, error] of [
        [{}, "missing_argument"],
        [{ runId: "nope" }, "no_run"],
        [{ runId: "MCP-audit" }, "not_readable"],
      ] as const
    ) {
      const refused = await callRunStateTool(deps, "wait_run", args);
      assertEquals(refused?.isError, true);
      assertEquals(JSON.parse(refused?.text ?? "{}").error, error);
    }
  });
});

test("wait_run is a read tool: listed and callable without execution enabled", async () => {
  await withStore(async (store) => {
    const { build } = makePipeline();
    await seedRun(
      store,
      "run-done",
      "promote",
      "succeeded",
      "2026-01-01T00:00:00.000Z",
    );
    const server = new McpServer(build, { stateStore: store });
    const result = await call(server, "wait_run", { runId: "run-done" });
    assertEquals(result.isError, false);
    assertEquals(JSON.parse(result.text).finished, true);
  });
});
