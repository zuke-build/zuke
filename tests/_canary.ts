// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The canary body the cancel tests run: it bakes in one long `$` command that
 * writes no state, so only the run's watch on its own record can stop it.
 *
 * @module
 */

import { RuntimeTasks } from "../packages/core/mod.ts";
import { $ } from "../packages/core/src/shell.ts";
import { EVAL } from "./_eval.ts";

/** A child that sleeps far longer than any test should take. */
const SLEEP = "setTimeout(() => {}, 120000)";

/**
 * A canary body that records into `log`: `canary started`, then `bake aborted`
 * when its long command is stopped, or `promoted` when that command ends.
 */
export function canaryBody(log: string[]): () => Promise<void> {
  return async () => {
    log.push("canary started");
    try {
      await $`${RuntimeTasks.execPath()} ${EVAL} ${SLEEP}`.quiet();
    } catch (error) {
      log.push("bake aborted");
      throw error;
    }
    log.push("promoted");
  };
}
