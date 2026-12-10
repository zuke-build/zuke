// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: `zuke cancel` of a run whose body is busy in one long command.
 *
 * The run is live in this process, started through `execute` with a short
 * status poll; the cancel goes through the real CLI `main()`, as it would from
 * an operator's shell or an MCP `cancel_run`. Before #1308 the body only
 * learned of the cancel once its command ended, so a canary baked and promoted
 * after it was cancelled. Now the run's watch on its own record aborts the
 * command, the body's error handling runs, and nothing after it does.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import {
  Build,
  defaultStateHost,
  execute,
  FileSystemStateStore,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { $ } from "../../packages/core/src/shell.ts";
import { EVAL } from "../_eval.ts";
import { until } from "../_until.ts";
import { runCli, withStateDir } from "./_harness.ts";

/** A child that sleeps far longer than the test may take. */
const SLEEP = "setTimeout(() => {}, 120000)";

/** What the canary did, in order; shared by every instance of the build. */
const log: string[] = [];

/** A canary that bakes in one long command, then promotes. */
class Release extends Build {
  canary = target().executes(async () => {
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

test("zuke cancel stops a live body that writes no state", async () => {
  await withStateDir(async (dir) => {
    log.length = 0;
    const store = new FileSystemStateStore(dir, defaultStateHost);
    const build = new Release();
    const started = Date.now();
    const live = execute(build, build.canary, {
      silent: true,
      state: true,
      statusPollMs: 20,
    });
    await until("the canary to start", () => log.includes("canary started"));
    const runs = await store.listRuns({ status: "running" });
    assertEquals(runs.length, 1);
    const id = runs[0].id;

    const cancelled = await runCli(Release, ["cancel", id, "--actor", "ops"]);
    assertEquals(cancelled.code, 0, cancelled.out + cancelled.err);

    const result = await live;
    assertEquals(result.cancelled, true);
    assertEquals(log, ["canary started", "bake aborted"]);
    assertEquals(Date.now() - started < 30_000, true);
    const record = (await store.getRun(id))?.record;
    assertEquals(record?.status, "cancelled");
    assertEquals(record?.events.some((e) => e.tool === "cancel"), true);
  });
});
