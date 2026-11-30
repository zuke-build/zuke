// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Finding the npm that changes a Node project's dependencies.
 *
 * `zuke add`, `remove`, `cache` and `relock` run npm in a project whose
 * `zuke.json` says `"runtime": "node"`. The order is the one of the build's
 * Node runner: whatever `PATH` resolves first, then the pinned Node `zuke`
 * installs into `ZUKE_NODE_HOME` (`~/.zuke/node` by default), which it can
 * also install on the spot (`runtime_install.ts`). As in
 * `deno_path.ts`, a candidate is tried by spawning it, which leaves `PATHEXT`
 * (`npm.cmd` on Windows) to the OS.
 *
 * @module
 */

import {
  defaultDenoHost,
  type DenoHost,
  type Provision,
  spawnFirst,
} from "./deno_path.ts";
import { NODE_PIN } from "./node_pin.ts";
import { cachedNodeCandidates } from "./node_path.ts";

/**
 * The npm executables to try, in order: the bare name for `PATH`, then the
 * one beside the pinned Node `zuke` installs. That one is left out when
 * the environment names no absolute directory to find it in.
 */
export function npmCandidates(host: DenoHost = defaultDenoHost): string[] {
  return cachedNodeCandidates("npm", "npm.cmd", host);
}

/**
 * Run `npm <args>` in `cwd` with the terminal's output, trying each candidate
 * in order and skipping the ones that are not installed, and return its exit
 * code. The cached npm runs with its Node first on `PATH`, which its script
 * needs to start ({@link spawnFirst} does both).
 *
 * @throws {Error} naming every candidate tried when none is installed.
 */
export async function runNpm(
  args: string[],
  cwd: string,
  candidates: readonly string[] = npmCandidates(),
  provision?: Provision,
): Promise<number> {
  const child = await spawnFirst(
    args,
    { cwd, stdin: "null", stdout: "inherit", stderr: "inherit" },
    candidates,
    (tried) =>
      new Error(
        `zuke: this is a Node project, and no npm was found — tried ` +
          `${tried.join(", ")}. Put Node ${
            NODE_PIN.version.split(".")[0]
          } or newer on PATH, or run zuke again and let it install Node ` +
          `${NODE_PIN.version}.`,
      ),
    provision,
  );
  return (await child.status).code;
}
