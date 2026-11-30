// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Installing the runtime a build needs when the machine has none.
 *
 * A build file runs on Node or on Deno. When `zuke` finds neither the one on
 * `PATH` nor the pinned release it installed before, it offers to install the
 * pinned release itself. A `zuke` on Deno asks first on a terminal; one on
 * Node (the standalone binary, the npm package) has no `confirm` to ask with
 * yet, so it installs and says so on stderr, as every `zuke` does with no
 * terminal to ask on (CI, a pipe, an MCP client). The
 * download is verified against the SHA-256 pinned in `node_pin.ts` or
 * `deno_pin.ts` before anything is unpacked, by core's `installTree` and
 * `installRelease`.
 *
 * Node goes to `ZUKE_NODE_HOME/v<pin>` (`~/.zuke/node` by default), Deno to
 * `DENO_INSTALL/bin` (`~/.deno/bin`), which is where `nodeCandidates` and
 * `denoCandidates` look on the next run. uv, for a Python build whose
 * `sdk.command` runs it, goes to `ZUKE_UV_HOME/v<pin>` (`~/.zuke/uv`), from
 * the PyPI wheel `uv_pin.ts` pins (see `uv_path.ts`).
 *
 * The option builders are pure, so what is downloaded from where and checked
 * against what is unit-tested; the prompt and the download sit behind
 * {@link RuntimeSetup}, so no test reaches the network.
 *
 * @module
 */

import {
  type AbsolutePath,
  hostPlatform,
  installRelease,
  type InstallReleaseOptions,
  installTree,
  type InstallTreeOptions,
  type Platform,
  RuntimeTasks,
} from "@zuke/core";
import {
  defaultDenoHost,
  type DenoHost,
  denoInstallDir,
  installDirFrom,
} from "./deno_path.ts";
import { DENO_PIN, denoReleaseTag, type DenoTarget } from "./deno_pin.ts";
import { NODE_DIST_URL, NODE_PIN, type NodePlatform } from "./node_pin.ts";
import { nodeHomeRoot } from "./node_path.ts";
import { UV_PIN } from "./uv_pin.ts";
import { output } from "./output.ts";

/** The `os-arch` of a {@link Platform}, as the tables below key it. */
function slug(platform: Platform): string {
  return `${platform.os}-${platform.arch}`;
}

/** Node's dist platform for each host this CLI runs on. */
const NODE_PLATFORMS: Readonly<Record<string, NodePlatform>> = {
  "linux-x86_64": "linux-x64",
  "linux-aarch64": "linux-arm64",
  "macos-x86_64": "darwin-x64",
  "macos-aarch64": "darwin-arm64",
  "windows-x86_64": "win-x64",
  "windows-aarch64": "win-arm64",
};

/** Deno's release target for each host this CLI runs on. */
const DENO_TARGETS: Readonly<Record<string, DenoTarget>> = {
  "linux-x86_64": "x86_64-unknown-linux-gnu",
  "linux-aarch64": "aarch64-unknown-linux-gnu",
  "macos-x86_64": "x86_64-apple-darwin",
  "macos-aarch64": "aarch64-apple-darwin",
  "windows-x86_64": "x86_64-pc-windows-msvc",
  "windows-aarch64": "aarch64-pc-windows-msvc",
};

/** The entry of `table` for `platform`, or a refusal naming the platform. */
function pinnedFor<T>(
  table: Readonly<Record<string, T>>,
  platform: Platform,
  runtime: string,
): T {
  const value = table[slug(platform)];
  if (value === undefined) {
    throw new Error(
      `zuke: there is no pinned ${runtime} release for ${slug(platform)}; ` +
        `install ${runtime} yourself and put it on PATH.`,
    );
  }
  return value;
}

/**
 * What installs the pinned Node into `root/v<pin>`: the official
 * `nodejs.org` archive for the platform (`.zip` on Windows, `.tar.gz`
 * elsewhere), its top directory stripped, checked against {@link NODE_PIN}.
 */
export function nodeTreeOptions(
  root: AbsolutePath,
  platform: Platform,
): InstallTreeOptions {
  const dist = pinnedFor(NODE_PLATFORMS, platform, "Node");
  const archive = platform.os === "windows" ? "zip" : "tar.gz";
  const version = NODE_PIN.version;
  return {
    name: `v${version}`,
    destDir: root.path,
    archive,
    strip: 1,
    bins: [platform.os === "windows" ? "node.exe" : "bin/node"],
    checksum: NODE_PIN.checksums[dist],
    url: () =>
      `${NODE_DIST_URL}/v${version}/node-v${version}-${dist}.${archive}`,
  };
}

/**
 * What installs the pinned Deno into `binDir`: the release's
 * `deno-<target>.zip` from GitHub, checked against {@link DENO_PIN}.
 */
export function denoReleaseOptions(
  binDir: AbsolutePath,
  platform: Platform,
): InstallReleaseOptions {
  const target = pinnedFor(DENO_TARGETS, platform, "Deno");
  return {
    name: "deno",
    destDir: binDir.path,
    archive: "zip",
    binaryPath: platform.os === "windows" ? "deno.exe" : "deno",
    checksum: DENO_PIN.checksums[target],
    url: () =>
      `https://github.com/denoland/deno/releases/download/${
        denoReleaseTag(DENO_PIN)
      }/deno-${target}.zip`,
  };
}

/**
 * What installs the pinned uv into `binDir`: the platform's wheel from PyPI,
 * checked against {@link UV_PIN}, with the `uv` binary taken from the wheel's
 * `scripts` directory.
 */
export function uvReleaseOptions(
  binDir: AbsolutePath,
  platform: Platform,
): InstallReleaseOptions {
  const wheel = pinnedFor(UV_PIN.wheels, platform, "uv");
  const binary = platform.os === "windows" ? "uv.exe" : "uv";
  return {
    name: "uv",
    destDir: binDir.path,
    archive: "zip",
    binaryPath: `uv-${UV_PIN.version}.data/scripts/${binary}`,
    checksum: wheel.sha256,
    url: () => wheel.url,
  };
}

/**
 * The questions and side effects of installing a runtime, injectable so the
 * consent flow is testable without a terminal or a download.
 */
export interface RuntimeSetup {
  /** Whether there is a terminal to ask on (stdin is one). */
  interactive(): boolean;
  /** Ask a yes/no question on the terminal. */
  confirm(question: string): boolean;
  /** Say something on stderr. */
  notice(line: string): void;
  /** Install the pinned Node into `root/v<pin>`. */
  installNode(root: AbsolutePath): Promise<void>;
  /** Install the pinned Deno into `binDir`. */
  installDeno(binDir: AbsolutePath): Promise<void>;
  /** Install the pinned uv into `binDir`. */
  installUv(binDir: AbsolutePath): Promise<void>;
}

/** What a prompt needs of a {@link RuntimeSetup}: the terminal and stderr. */
export type ConsentSetup = Pick<
  RuntimeSetup,
  "interactive" | "confirm" | "notice"
>;

/** What {@link provisionUv} needs: the prompt, and the uv installer. */
export type UvSetup = ConsentSetup & Pick<RuntimeSetup, "installUv">;

/** The real {@link RuntimeSetup}: the terminal, stderr and core's installers. */
export const defaultRuntimeSetup: RuntimeSetup = {
  // shortcut: Node has no global confirm, so a CLI on Node installs with a
  // notice instead of asking; ask there once core exports its line reader.
  interactive: () =>
    RuntimeTasks.isTerminal("stdin") &&
    typeof globalThis.confirm === "function",
  confirm: (question) => confirm(question),
  notice: (line) => output.error(line),
  installNode: async (root) => {
    await installTree(nodeTreeOptions(root, hostPlatform()));
  },
  installDeno: async (binDir) => {
    await installRelease(denoReleaseOptions(binDir, hostPlatform()));
  },
  installUv: async (binDir) => {
    await installRelease(uvReleaseOptions(binDir, hostPlatform()));
  },
};

/**
 * Ask before installing `what` into `where` on a terminal, or announce it
 * without one.
 *
 * @throws `declined` when the person says no.
 */
function agree(
  setup: ConsentSetup,
  what: string,
  where: string,
  declined: Error,
): void {
  if (!setup.interactive()) {
    setup.notice(`zuke: ${what} was not found — installing it into ${where}.`);
    return;
  }
  const question = `zuke: this build needs ${what}, which was not found. ` +
    `Install it into ${where} now (downloaded, checksum-verified)?`;
  if (!setup.confirm(question)) throw declined;
}

/**
 * A provision step for {@link "./deno_path.ts".spawnFirst}: install the pinned
 * Node, then return the path of `name` in it (`node`, or `npm`, whose
 * `windowsFile` is `npm.cmd`).
 *
 * @throws the not-found error it is given, when the person declines or the
 * environment names no home to install into.
 */
export function provisionNode(
  name: string,
  windowsFile: string,
  setup: RuntimeSetup = defaultRuntimeSetup,
  host: DenoHost = defaultDenoHost,
): (notFound: Error) => Promise<string> {
  return async (notFound) => {
    const root = nodeHomeRoot(host);
    if (root === undefined) throw notFound;
    const release = root(`v${NODE_PIN.version}`);
    agree(setup, `Node ${NODE_PIN.version}`, release.path, notFound);
    await setup.installNode(root);
    return host.windows()
      ? release(windowsFile).path
      : release("bin", name).path;
  };
}

/**
 * A provision step for {@link "./deno_path.ts".spawnFirst}: install the pinned
 * Deno into the bootstrap directory and return its path.
 *
 * @throws the not-found error it is given, when the person declines or the
 * environment names no directory to install into.
 */
export function provisionDeno(
  setup: RuntimeSetup = defaultRuntimeSetup,
  host: DenoHost = defaultDenoHost,
): (notFound: Error) => Promise<string> {
  return async (notFound) => {
    const install = denoInstallDir(host);
    if (install === undefined) throw notFound;
    const bin = install("bin");
    agree(setup, `Deno ${DENO_PIN.version}`, bin.path, notFound);
    await setup.installDeno(bin);
    return bin(host.windows() ? "deno.exe" : "deno").path;
  };
}

/**
 * The directory the pinned uv is installed in: `ZUKE_UV_HOME/v<pin>`, or
 * `~/.zuke/uv/v<pin>`. `undefined` when the environment names no absolute
 * directory for it.
 */
export function uvHome(host: DenoHost): AbsolutePath | undefined {
  return installDirFrom(host, "ZUKE_UV_HOME", ".zuke", "uv")?.(
    `v${UV_PIN.version}`,
  );
}

/** The path of the pinned uv's binary in `home`. */
export function uvBinary(home: AbsolutePath, host: DenoHost): string {
  return home(host.windows() ? "uv.exe" : "uv").path;
}

/**
 * A provision step for a worker that runs `uv`: install the pinned uv into
 * {@link uvHome} and return its path.
 *
 * @throws the not-found error it is given, when the person declines or the
 * environment names no directory to install into.
 */
export function provisionUv(
  setup: UvSetup = defaultRuntimeSetup,
  host: DenoHost = defaultDenoHost,
): (notFound: Error) => Promise<string> {
  return async (notFound) => {
    const home = uvHome(host);
    if (home === undefined) throw notFound;
    agree(setup, `uv ${UV_PIN.version}`, home.path, notFound);
    await setup.installUv(home);
    return uvBinary(home, host);
  };
}
