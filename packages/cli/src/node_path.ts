// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Finding the Node a build file on Node runs with.
 *
 * A project whose `zuke.json` says `"runtime": "node"` runs as
 * `node <build>`. The `node` is whatever `PATH` resolves first, then the
 * pinned Node `zuke` installs into `ZUKE_NODE_HOME` (`~/.zuke/node` by
 * default; see `runtime_install.ts`), so a machine whose only Node is the one
 * `zuke` fetched still runs the build.
 *
 * @module
 */

import { type AbsolutePath, absolutePath } from "@zuke/core";
import { defaultDenoHost, type DenoHost, firstSet } from "./deno_path.ts";
import { NODE_PIN } from "./node_pin.ts";

/** Where to download Node from, named when none is found. */
export const NODE_INSTALL_DOCS = "https://nodejs.org/en/download";

/**
 * The directory pinned Node releases live in, one `v<version>` directory
 * each: `ZUKE_NODE_HOME`, or `~/.zuke/node`. `undefined` when the environment
 * names no absolute directory for it.
 */
export function nodeHomeRoot(host: DenoHost): AbsolutePath | undefined {
  const explicit = firstSet(host, "ZUKE_NODE_HOME");
  const home = firstSet(host, "HOME", "USERPROFILE");
  try {
    if (explicit !== undefined) return absolutePath(explicit);
    if (home !== undefined) return absolutePath(home)(".zuke", "node");
  } catch {
    // A relative ZUKE_NODE_HOME or HOME names no place to look.
  }
  return undefined;
}

/**
 * The executables to try for `name`, in order: the bare name for `PATH`, then
 * the one in the pinned Node `zuke` installs (`bin/<name>`, or
 * `windowsFile` at the release's root on Windows), where the environment
 * names a place for it.
 */
export function cachedNodeCandidates(
  name: string,
  windowsFile: string,
  host: DenoHost,
): string[] {
  const release = nodeHomeRoot(host)?.(`v${NODE_PIN.version}`);
  if (release === undefined) return [name];
  return [
    name,
    host.windows() ? release(windowsFile).path : release("bin", name).path,
  ];
}

/** The Node executables to try: `node` on `PATH`, then the pinned one `zuke` installs. */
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
        `and put it on PATH (${NODE_INSTALL_DOCS}), or run zuke again and let ` +
        `it install Node ${NODE_PIN.version}.`,
    );
    this.tried = tried;
  }
}
