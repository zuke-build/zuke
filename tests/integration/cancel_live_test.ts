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
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import {
  Build,
  defaultStateHost,
  EnvTasks,
  execute,
  FileSystemStateStore,
  target,
} from "../../packages/core/mod.ts";
import { canaryBody } from "../_canary.ts";
import { until } from "../_until.ts";
import { runCli, withStateDir } from "./_harness.ts";

/** What the canary did, in order; shared by every instance of the build. */
const log: string[] = [];

/**
 * A canary that bakes in one long command, then promotes. Its command marks
 * its child running in the run's own state directory, so each run has its
 * own mark.
 */
class Release extends Build {
  canary = target().executes(() => canaryBody(log, readyMark())());
}

/** Where a run's canary command marks its child running: its state dir. */
function readyMark(): string {
  return `${EnvTasks.get("ZUKE_STATE_DIR")}/ready`;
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
    await until(
      "the canary's command to start its child",
      () => log.includes("child started"),
      30_000,
    );
    const runs = await store.listRuns({ status: "running" });
    assertEquals(runs.length, 1);
    const id = runs[0].id;

    const cancelled = await runCli(Release, ["cancel", id, "--actor", "ops"]);
    assertEquals(cancelled.code, 0, cancelled.out + cancelled.err);
    // It says the cleanup runs in the process executing the run.
    assertStringIncludes(
      cancelled.out + cancelled.err,
      "Another process is executing this run",
    );

    const result = await live;
    assertEquals(result.cancelled, true);
    assertEquals(log, ["canary started", "child started", "bake aborted"]);
    assertEquals(Date.now() - started < 30_000, true);
    const record = (await store.getRun(id))?.record;
    assertEquals(record?.status, "cancelled");
    assertEquals(record?.events.some((e) => e.tool === "cancel"), true);
  });
});
