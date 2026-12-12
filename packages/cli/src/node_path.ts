// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Finding the Node a build file on Node runs with.
 *
 * A project whose `zuke.json` says `"runtime": "node"` runs as
 * `node <build>`. The order is the one of the launchers: the `node` on `PATH`
 * when it is at least the pinned major version, then the release `zuke` keeps
 * in `ZUKE_NODE_HOME` (`~/.zuke/node` by default), which it installs there
 * when neither is found (see `runtime_install.ts`). That release is the pinned
 * one, or the one `NODE_VERSION` names.
 *
 * `PATH` is walked here, and not left to the operating system by spawning the
 * bare name, because the directory matters too: it goes first on the build's
 * `PATH`, so the `npm` and `npx` the build runs are that Node's.
 *
 * @module
 */

import {
  type AbsolutePath,
  absolutePath,
  FileTasks,
  ProcessTasks,
} from "@zuke/core";
import {
  defaultDenoHost,
  type DenoHost,
  firstSet,
  installDirFrom,
} from "./deno_path.ts";
import { NODE_PIN } from "./node_pin.ts";

/** The oldest major version of a `node` on `PATH` that runs a build. */
export const MIN_NODE_MAJOR = Number(NODE_PIN.version.split(".")[0]);

/** Where to download Node from, named when none is found. */
export const NODE_INSTALL_DOCS = "https://nodejs.org/en/download";

/**
 * The directory pinned Node releases live in, one `v<version>` directory
 * each: `ZUKE_NODE_HOME`, or `~/.zuke/node`. `undefined` when the environment
 * names no absolute directory for it.
 */
export function nodeHomeRoot(host: DenoHost): AbsolutePath | undefined {
  return installDirFrom(host, "ZUKE_NODE_HOME", ".zuke", "node");
}

/** One exact release: anything else could name a path outside the cache. */
const EXACT_RELEASE = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;

/**
 * The Node release `zuke` keeps and installs, without its `v`: the one
 * `NODE_VERSION` names, else the pinned one.
 *
 * @throws {Error} when `NODE_VERSION` is not one exact release.
 */
export function nodeReleaseVersion(host: DenoHost): string {
  const named = firstSet(host, "NODE_VERSION");
  if (named === undefined) return NODE_PIN.version;
  const version = named.replace(/^v/, "");
  if (!EXACT_RELEASE.test(version)) {
    throw new Error(
      `zuke: NODE_VERSION=${named} is not one exact release (e.g. ` +
        `${NODE_PIN.version}). Name one, with NODE_SHA256, or unset it to use ` +
        `the pinned ${NODE_PIN.version}.`,
    );
  }
  return version;
}

/** The `node` executable of `release`, a directory `zuke` installed a Node into. */
export function nodeIn(release: AbsolutePath, host: DenoHost): string {
  return host.windows()
    ? release("node.exe").path
    : release("bin", "node").path;
}

/** Whether `path` is a file this user could run; an unreadable one is not. */
async function isProgram(path: string): Promise<boolean> {
  try {
    const info = await FileTasks.stat(path);
    return info.isFile && (info.mode === null || (info.mode & 0o111) !== 0);
  } catch {
    return false;
  }
}

/**
 * The first `node` on `PATH`, as an absolute path, or `undefined` when there
 * is none. An entry that is not an absolute directory is skipped, so the
 * working directory is never searched.
 */
export async function nodeOnPath(
  host: DenoHost = defaultDenoHost,
): Promise<string | undefined> {
  const windows = host.windows();
  for (const entry of (host.env("PATH") ?? "").split(windows ? ";" : ":")) {
    let dir: AbsolutePath;
    try {
      // Windows allows an entry to be quoted.
      dir = absolutePath(windows ? entry.replaceAll('"', "") : entry);
    } catch {
      continue;
    }
    const node = dir(windows ? "node.exe" : "node").path;
    if (await isProgram(node)) return node;
  }
  return undefined;
}

/**
 * The version `node` reports when asked in `cwd`, or `undefined` when it
 * cannot say: a version manager's shim with no Node installed behind it. The
 * directory matters, because such a shim picks its Node by the project's.
 */
async function reportedVersion(
  node: string,
  cwd: string,
): Promise<string | undefined> {
  try {
    const { stdout } = await ProcessTasks.run(
      node,
      (s) =>
        s.args("--version").cwd(cwd).stdin("null").stdout("piped")
          .stderr("null"),
    );
    return /^v([0-9]+\.\S+)/.exec(new TextDecoder().decode(stdout))?.[1];
  } catch {
    return undefined;
  }
}

/**
 * The absolute path of the Node that runs the project at `root`: the one on
 * `PATH` when it is new enough, then the one `zuke` keeps, then the one
 * `provision` installs.
 *
 * @throws what `provision` throws, given a {@link NodeNotFoundError} that
 * names every Node looked at and why it was passed over.
 */
export async function resolveNode(
  root: string,
  provision: (notFound: Error) => Promise<string>,
  host: DenoHost = defaultDenoHost,
): Promise<string> {
  const tried: string[] = [];
  const onPath = await nodeOnPath(host);
  if (onPath === undefined) {
    tried.push("node on PATH");
  } else {
    const version = await reportedVersion(onPath, root);
    if (Number.parseInt(version ?? "", 10) >= MIN_NODE_MAJOR) return onPath;
    tried.push(
      `${onPath} (${
        version === undefined ? "reports no version" : `Node ${version}`
      })`,
    );
  }
  const home = nodeHomeRoot(host);
  if (home !== undefined) {
    const kept = nodeIn(home(`v${nodeReleaseVersion(host)}`), host);
    if (await isProgram(kept)) return kept;
    tried.push(kept);
  }
  return await provision(new NodeNotFoundError(tried));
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
    super(
      `zuke: this build runs on Node (zuke.json's "runtime"), and no ` +
        `Node ${MIN_NODE_MAJOR} or newer was found — tried ` +
        `${tried.join(", ")}. Install Node ${MIN_NODE_MAJOR} or newer ` +
        `and put it on PATH (${NODE_INSTALL_DOCS}), or run zuke again and let ` +
        `it install Node ${NODE_PIN.version}.`,
    );
    this.tried = tried;
  }
}
