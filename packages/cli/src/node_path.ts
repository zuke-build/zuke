// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Finding the Node a build file on Node runs with.
 *
 * A project whose `zuke.json` says `"runtime": "node"` and has no launcher for
 * `zuke` to hand the run to (none written, or Windows, where files carry no
 * mode) runs as `node <build>`. The order follows the launchers, without
 * their version check: whatever `PATH` resolves first, then the pinned Node
 * they download into
 * `ZUKE_NODE_HOME` (`~/.zuke/node` by default), so a machine whose only Node
 * is the one `./zuke` fetched still runs the build. When neither is there the
 * run stops with how to get one, instead of a bare spawn failure.
 *
 * @module
 */

import { type AbsolutePath, absolutePath } from "@zuke/core";
import { defaultDenoHost, type DenoHost, firstSet } from "./deno_path.ts";
import { NODE_PIN } from "./node_pin.ts";

/** Where to download Node from, named when none is found. */
export const NODE_INSTALL_DOCS = "https://nodejs.org/en/download";

/**
 * The directory the launchers unpack the pinned Node into:
 * `ZUKE_NODE_HOME/v<pin>`, or `~/.zuke/node/v<pin>`. `undefined` when the
 * environment names no absolute directory to find it in.
 */
export function pinnedNodeHome(host: DenoHost): AbsolutePath | undefined {
  const explicit = firstSet(host, "ZUKE_NODE_HOME");
  const home = firstSet(host, "HOME", "USERPROFILE");
  try {
    const root = explicit !== undefined
      ? absolutePath(explicit)
      : home !== undefined
      ? absolutePath(home)(".zuke", "node")
      : undefined;
    return root?.(`v${NODE_PIN.version}`);
  } catch {
    // A relative ZUKE_NODE_HOME or HOME names no place to look.
    return undefined;
  }
}

/**
 * The executables to try for `name`, in order: the bare name for `PATH`, then
 * the one in the pinned Node the launchers cache (`bin/<name>`, or
 * `windowsFile` at the release's root on Windows), where the environment
 * names a place for it.
 */
export function cachedNodeCandidates(
  name: string,
  windowsFile: string,
  host: DenoHost,
): string[] {
  const release = pinnedNodeHome(host);
  if (release === undefined) return [name];
  return [
    name,
    host.windows() ? release(windowsFile).path : release("bin", name).path,
  ];
}

/** The Node executables to try: `node` on `PATH`, then the launchers' cached one. */
export function nodeCandidates(host: DenoHost = defaultDenoHost): string[] {
  return cachedNodeCandidates("node", "node.exe", host);
}

/** Thrown when no Node could be found to run a build file on Node with. */
export class NodeNotFoundError extends Error {
  /** The error's name, as reported by `String(error)` and stack traces. */
  override name = "NodeNotFoundError";

  /** The executables that were looked for and not found, in the order tried. */
  readonly tried: readonly string[];

  /**
   * Build the failure from the candidates that were tried, in order.
   *
   * @param tried The executables that were looked for and not found.
   */
  constructor(tried: readonly string[]) {
    const major = NODE_PIN.version.split(".")[0];
    super(
      `zuke: this build runs on Node (zuke.json's "runtime"), and none was ` +
        `found — tried ${tried.join(", ")}. Install Node ${major} or newer ` +
        `and put it on PATH (${NODE_INSTALL_DOCS}), or run the build through ` +
        `the project's launcher (./zuke, or .\\zuke.ps1 on Windows), which ` +
        `installs a pinned Node itself.`,
    );
    this.tried = tried;
  }
}
