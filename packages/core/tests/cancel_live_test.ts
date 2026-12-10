// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Unit: a run cancelled by another process while one of its bodies is busy in
 * a long `$` command that writes no state. The owner learns of the cancel from
 * the watch it keeps on its own record, not from a write, so the command is
 * stopped within one poll and nothing after it runs (#1308).
 */

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import { Build, discoverTargets } from "../src/build.ts";
import { target } from "../src/target.ts";
import { execute, type Reporter } from "../src/executor.ts";
import { cancelRun } from "../src/cancel.ts";
import { $ } from "../src/shell.ts";
import { RuntimeTasks } from "../mod.ts";
import { lockKey } from "../src/state/lock.ts";
import { withTempStore } from "../../../tests/_store.ts";
import { until } from "../../../tests/_until.ts";
import { EVAL } from "../../../tests/_eval.ts";

/** A child that sleeps far longer than any test should take. */
const SLEEP = "setTimeout(() => {}, 120000)";

/** A reporter that keeps the info lines it is given. */
function recording(): { reporter: Reporter; info: string[] } {
  const info: string[] = [];
  const reporter: Reporter = {
    info: (line) => void info.push(line),
    error: (line) => void info.push(line),
  };
  return { reporter, info };
}

/** A canary that bakes in one long command, then promotes. */
function makeRelease(log: string[]) {
  class Release extends Build {
    canary = target()
      .lock((s) => s.lockKey("production").withTtl("1m").holdForRun())
      .executes(async () => {
        log.push("canary started");
        try {
          await $`${RuntimeTasks.execPath()} ${EVAL} ${SLEEP}`.quiet();
        } catch (error) {
          log.push("bake aborted");
          throw error;
        }
        log.push("promoted");
      });
  }
  const build = new Release();
  discoverTargets(build);
  return build;
}

test("a cancel from another process stops a body busy in a long command", async () => {
  await withTempStore(async (store) => {
    const log: string[] = [];
    const build = makeRelease(log);
    const { reporter, info } = recording();
    const started = Date.now();
    const runP = execute(build, build.canary, {
      reporter,
      stateStore: store,
      statusPollMs: 20,
    });
    await until("the canary to start", () => log.includes("canary started"));
    const id = (await store.listRuns({}))[0].id;

    // Another process cancels: it settles the record and leaves the run's
    // lock to the process whose body is still running.
    const cancel = await cancelRun(makeRelease([]), {
      runId: id,
      stateStore: store,
      silent: true,
    });
    assertEquals(cancel.status, "cancelled");

    const result = await runP;
    assertEquals(result.cancelled, true);
    assertEquals(log, ["canary started", "bake aborted"]);
    // Stopped by the watch, long before the two-minute command could end.
    assertEquals(Date.now() - started < 30_000, true);
    assertStringIncludes(info.join("\n"), "cancelled by another process");
    assertEquals((await store.getRun(id))?.record.status, "cancelled");

    // The body has stopped, so the run gave its lock back.
    const lock = await store.acquireLock(
      lockKey("production"),
      { actor: "rollback", runId: "other", since: new Date().toISOString() },
      1_000,
    );
    assertEquals(lock.ok, true, "the cancelled run kept its lock");
  });
});

test("execute refuses a poll interval the watch cannot keep", async () => {
  const build = makeRelease([]);
  await assertRejects(
    () => execute(build, build.canary, { silent: true, statusPollMs: 0 }),
    RangeError,
    "statusPollMs",
  );
});
