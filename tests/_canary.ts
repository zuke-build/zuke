// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The canary body the cancel tests run: it bakes in one long `$` command that
 * writes no state, so only the run's watch on its own record can stop it. The
 * command is a script that has started a child of its own, as a deploy script
 * waits on the tool it started, so it stops promptly only when that child is
 * stopped with it.
 *
 * @module
 */

import { FileTasks, RuntimeTasks } from "../packages/core/mod.ts";
import { $ } from "../packages/core/src/shell.ts";
import { EVAL } from "./_eval.ts";
import { until } from "./_until.ts";

/** A process that sleeps far longer than any test should take. */
const SLEEP = "setTimeout(() => {}, 120000)";

/**
 * A script that starts `child`, a script of its own, as its child, sharing
 * its output, and then runs `then`, in which the started child is
 * `grandchild`. The child holds the output pipe for as long as it runs.
 */
export function startingChild(child: string, then: string): string {
  const argv = JSON.stringify([EVAL, child]);
  return `
    const { spawn } = await import("node:child_process");
    const grandchild = spawn(process.execPath, ${argv}, {
      stdio: ["ignore", "inherit", "inherit"],
    });
    ${then}`;
}

/**
 * A script that starts {@link SLEEP} as a child of its own, sharing its
 * output, creates the file `ready` once that child runs, and then sleeps
 * itself. Stopping the script alone would leave the child holding the
 * output pipe, and the `$` reading it waiting, for the whole sleep.
 */
export function scriptWithChild(ready: string): string {
  return startingChild(
    SLEEP,
    `const { writeFileSync } = await import("node:fs");
    writeFileSync(${JSON.stringify(ready)}, "");
    ${SLEEP};`,
  );
}

/**
 * Run {@link scriptWithChild} and report, through `started`, when its child
 * runs. Its input is empty, as under CI or an agent: a command that inherits
 * a terminal stays in the terminal's process group, and is stopped alone.
 */
export async function runScriptWithChild(
  ready: string,
  started: () => void,
): Promise<void> {
  const command = $`${RuntimeTasks.execPath()} ${EVAL} ${
    scriptWithChild(ready)
  }`.stdin("").quiet();
  let settled = false;
  const done = command.then(
    () => settled = true,
    (error) => {
      settled = true;
      throw error;
    },
  );
  await until(
    "the script's child",
    async () => settled || await FileTasks.exists(ready),
    30_000,
  );
  if (!settled) started();
  await done;
}

/**
 * A canary body that records into `log`: `canary started`, `child started`
 * once the command's own child runs, then `bake aborted` when the command is
 * stopped, or `promoted` when it ends. `ready` is a path the command may
 * create, in a directory the test owns.
 */
export function canaryBody(log: string[], ready: string): () => Promise<void> {
  return async () => {
    log.push("canary started");
    try {
      await runScriptWithChild(ready, () => log.push("child started"));
    } catch (error) {
      log.push("bake aborted");
      throw error;
    }
    log.push("promoted");
  };
}
