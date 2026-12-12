// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Running the npm of a Node project.
 *
 * `zuke add`, `remove`, `cache` and `relock` change the dependencies of a
 * project whose `zuke.json` says `"runtime": "node"`, and a build's own are
 * installed before it runs (`node_modules.ts`). All of them use the npm that
 * came with the Node the build runs on (`node_path.ts`), so nothing is
 * installed for one Node and imported by another.
 *
 * @module
 */

import { absolutePath, type ChildProcess } from "@zuke/core";
import {
  defaultDenoHost,
  type DenoHost,
  pathWithDeno,
  spawnFirst,
} from "./deno_path.ts";
import { output } from "./output.ts";

/**
 * The npm executables to try for `node`, in order: the one beside it, then
 * the one on `PATH`, for a system that packages npm apart from Node.
 */
export function npmCandidates(
  node: string,
  host: DenoHost = defaultDenoHost,
): string[] {
  const dir = absolutePath(node).parent();
  return [dir(host.windows() ? "npm.cmd" : "npm").path, "npm"];
}

/** Which npm {@link runNpm} runs, and where its output goes. */
export interface NpmRun {
  /** The Node whose npm runs; its directory goes first on npm's `PATH`. */
  node: string;
  /** Put npm's output on stderr, because stdout belongs to something else. */
  quiet: boolean;
}

/**
 * Run `npm <args>` in `cwd` and return its exit code. `watch` is given the
 * child and resolves to its exit code, so a caller can see to the signals
 * while it runs.
 *
 * @throws {Error} naming every npm tried when none is installed.
 */
export async function runNpm(
  args: string[],
  cwd: string,
  { node, quiet }: NpmRun,
  watch: (child: ChildProcess) => Promise<number>,
): Promise<number> {
  const child = await spawnFirst(
    args,
    {
      cwd,
      env: pathWithDeno(node),
      stdin: "null",
      stdout: quiet ? "piped" : "inherit",
      stderr: "inherit",
    },
    npmCandidates(node),
    (tried) =>
      new Error(
        `zuke: this is a Node project, and ${node} has no npm — tried ` +
          `${tried.join(", ")}. Install npm, or a Node that comes with it.`,
      ),
  );
  if (!quiet) return await watch(child);
  // Read while npm runs: a full pipe would stop it.
  const [code, said] = await Promise.all([
    watch(child),
    new Response(child.stdout).text(),
  ]);
  for (const line of said.split("\n")) {
    if (line.trim() !== "") output.error(line.trimEnd());
  }
  return code;
}
