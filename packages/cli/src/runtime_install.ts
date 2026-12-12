// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Installing the runtime a build needs when the machine has none.
 *
 * A build file runs on Node or on Deno. When `zuke` finds neither the one on
 * `PATH` nor the pinned release it installed before, it offers to install the
 * pinned release itself: on a terminal it asks first, on Node (the standalone
 * binary, the npm package) as on Deno, and with no terminal to ask on (CI, a
 * pipe, an MCP client) it installs and says so on stderr. The
 * download is tried again when the network fails it, and verified against the
 * SHA-256 pinned in `node_pin.ts` or `deno_pin.ts` before anything is
 * unpacked, by core's `installTree` and `installRelease`. As in the launchers,
 * `NODE_VERSION` and `DENO_VERSION` name another release, and must come with
 * its `NODE_SHA256` or `DENO_SHA256`.
 *
 * Node goes to `ZUKE_NODE_HOME/v<version>` (`~/.zuke/node` by default), Deno to
 * `DENO_INSTALL/bin` (`~/.deno/bin`), which is where `resolveNode` and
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
  httpDownload,
  installRelease,
  type InstallReleaseOptions,
  installTree,
  type InstallTreeOptions,
  type PathLike,
  type Platform,
  RuntimeTasks,
} from "@zuke/core";
import {
  defaultDenoHost,
  type DenoHost,
  denoInstallDir,
  firstSet,
  installDirFrom,
} from "./deno_path.ts";
import { DENO_PIN, denoReleaseTag, type DenoTarget } from "./deno_pin.ts";
import { NODE_DIST_URL, NODE_PIN, type NodePlatform } from "./node_pin.ts";
import {
  MIN_NODE_MAJOR,
  nodeHomeRoot,
  nodeIn,
  nodeReleaseVersion,
} from "./node_path.ts";
import { UV_PIN } from "./uv_pin.ts";
import { output } from "./output.ts";
import { defaultSystem } from "./system.ts";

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

/** A release to install: what it is called, and what its download must hash to. */
export interface RuntimeRelease {
  /** The version, as the release's URL spells it. */
  version: string;
  /** The SHA-256 of the release's asset for this platform. */
  checksum: string;
}

/**
 * The release `runtime`'s `<RUNTIME>_VERSION` asks for, `version` already read
 * from it: the pinned checksum when that is the `pinned` release, else the one
 * `<RUNTIME>_SHA256` supplies.
 *
 * @throws {Error} when another release comes with no checksum: nothing
 * unverified is ever installed.
 */
function checkedRelease(
  host: DenoHost,
  runtime: "Node" | "Deno",
  version: string,
  pinned: RuntimeRelease,
): RuntimeRelease {
  if (version === pinned.version) return pinned;
  const variable = runtime.toUpperCase();
  const checksum = firstSet(host, `${variable}_SHA256`);
  if (checksum === undefined) {
    throw new Error(
      `zuke: ${variable}_VERSION=${version} overrides the pinned ` +
        `${pinned.version}, but no checksum is pinned for it. Set ` +
        `${variable}_SHA256 to the SHA-256 of that release's download for ` +
        `this platform, or unset ${variable}_VERSION.`,
    );
  }
  return { version, checksum };
}

/**
 * The Node release to install on `platform`: the pinned one, or the one
 * `NODE_VERSION` and `NODE_SHA256` name.
 *
 * @throws {Error} for an override with no checksum, or no exact version.
 */
export function nodeRelease(
  host: DenoHost,
  platform: Platform,
): RuntimeRelease {
  const dist = pinnedFor(NODE_PLATFORMS, platform, "Node");
  return checkedRelease(host, "Node", nodeReleaseVersion(host), {
    version: NODE_PIN.version,
    checksum: NODE_PIN.checksums[dist],
  });
}

/** A Deno release tag, as GitHub spells it. */
const DENO_TAG = /^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;

/**
 * The Deno release to install on `platform`, its version a release tag: the
 * pinned one, or the one `DENO_VERSION` and `DENO_SHA256` name.
 *
 * @throws {Error} for an override with no checksum, or no exact version:
 * `latest` has no fixed checksum to verify.
 */
export function denoRelease(
  host: DenoHost,
  platform: Platform,
): RuntimeRelease {
  const target = pinnedFor(DENO_TARGETS, platform, "Deno");
  const pinned = denoReleaseTag(DENO_PIN);
  const named = firstSet(host, "DENO_VERSION") ?? pinned;
  const tag = named.startsWith("v") ? named : `v${named}`;
  if (!DENO_TAG.test(tag)) {
    throw new Error(
      `zuke: DENO_VERSION=${named} is not one exact release (e.g. ` +
        `${pinned}), so there is no checksum to verify it against. Name one, ` +
        `with DENO_SHA256, or unset it to use the pinned ${pinned}.`,
    );
  }
  return checkedRelease(host, "Deno", tag, {
    version: pinned,
    checksum: DENO_PIN.checksums[target],
  });
}

/** How often a download is tried, as the launchers do. */
const DOWNLOAD_ATTEMPTS = 4;

/**
 * Download `url` to `dest`, trying again after 3, 6 and 9 seconds when it
 * fails: a release host's passing error should not fail a whole run.
 *
 * @throws the last attempt's error.
 */
export async function downloadWithRetries(
  url: string,
  dest: PathLike,
  notice: (line: string) => void = (line) => output.error(line),
  sleep: (ms: number) => Promise<void> = defaultSystem.sleep,
  download: (url: string, dest: PathLike) => Promise<void> = httpDownload,
): Promise<void> {
  for (let attempt = 1;; attempt++) {
    try {
      return await download(url, dest);
    } catch (error) {
      if (attempt >= DOWNLOAD_ATTEMPTS) throw error;
      const seconds = attempt * 3;
      notice(
        `zuke: the download failed (attempt ${attempt}/${DOWNLOAD_ATTEMPTS}: ` +
          `${error instanceof Error ? error.message : String(error)}); ` +
          `retrying in ${seconds}s...`,
      );
      await sleep(seconds * 1000);
    }
  }
}

/**
 * What installs a Node `release` into `root/v<version>`: the official
 * `nodejs.org` archive for the platform (`.zip` on Windows, `.tar.gz`
 * elsewhere), its top directory stripped, checked against its checksum.
 */
export function nodeTreeOptions(
  root: AbsolutePath,
  platform: Platform,
  { version, checksum }: RuntimeRelease,
): InstallTreeOptions {
  const dist = pinnedFor(NODE_PLATFORMS, platform, "Node");
  const archive = platform.os === "windows" ? "zip" : "tar.gz";
  return {
    name: `v${version}`,
    destDir: root.path,
    archive,
    strip: 1,
    bins: [platform.os === "windows" ? "node.exe" : "bin/node"],
    checksum,
    url: () =>
      `${NODE_DIST_URL}/v${version}/node-v${version}-${dist}.${archive}`,
  };
}

/**
 * What installs a Deno `release` into `binDir`: its `deno-<target>.zip` from
 * GitHub, checked against its checksum.
 */
export function denoReleaseOptions(
  binDir: AbsolutePath,
  platform: Platform,
  { version, checksum }: RuntimeRelease,
): InstallReleaseOptions {
  const target = pinnedFor(DENO_TARGETS, platform, "Deno");
  return {
    name: "deno",
    destDir: binDir.path,
    archive: "zip",
    binaryPath: platform.os === "windows" ? "deno.exe" : "deno",
    checksum,
    url: () =>
      `https://github.com/denoland/deno/releases/download/${version}/deno-${target}.zip`,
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
  /** Whether there is a terminal to ask on. */
  interactive(): boolean;
  /** Ask a yes/no question on the terminal. */
  confirm(question: string): boolean;
  /** Say something on stderr. */
  notice(line: string): void;
  /** Install a Node `release` into `root/v<version>`. */
  installNode(root: AbsolutePath, release: RuntimeRelease): Promise<void>;
  /** Install a Deno `release` into `binDir`. */
  installDeno(binDir: AbsolutePath, release: RuntimeRelease): Promise<void>;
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
  // The question goes to stdout, which a redirect or a pipe makes the build's.
  interactive: () =>
    RuntimeTasks.isTerminal("stdin") && RuntimeTasks.isTerminal("stdout"),
  // Core's prompt reads the terminal on Node as well as Deno.
  confirm: (question) => RuntimeTasks.confirm(question),
  notice: (line) => output.error(line),
  installNode: async (root, release) => {
    await installTree({
      ...nodeTreeOptions(root, hostPlatform(), release),
      download: (url, dest) => downloadWithRetries(url, dest),
    });
  },
  installDeno: async (binDir, release) => {
    await installRelease({
      ...denoReleaseOptions(binDir, hostPlatform(), release),
      download: (url, dest) => downloadWithRetries(url, dest),
    });
  },
  installUv: async (binDir) => {
    await installRelease({
      ...uvReleaseOptions(binDir, hostPlatform()),
      download: (url, dest) => downloadWithRetries(url, dest),
    });
  },
};

/**
 * Ask before installing `what` into `where` on a terminal, or announce it
 * without one. `need` is what was looked for, where that is not `what`.
 *
 * @throws `declined` when the person says no.
 */
function agree(
  setup: ConsentSetup,
  what: string,
  where: string,
  declined: Error,
  need = what,
): void {
  if (!setup.interactive()) {
    setup.notice(
      need === what
        ? `zuke: ${what} was not found — installing it into ${where}.`
        : `zuke: ${need} was not found — installing ${what} into ${where}.`,
    );
    return;
  }
  const question = `zuke: this build needs ${need}, which was not found. ` +
    `Install ${
      need === what ? "it" : what
    } into ${where} now (downloaded, checksum-verified)?`;
  if (!setup.confirm(question)) throw declined;
}

/**
 * A provision step for {@link "./node_path.ts".resolveNode}: install the Node
 * {@link nodeRelease} names and return the path of its `node`.
 *
 * @throws the not-found error it is given, when the person declines or the
 * environment names no home to install into.
 */
export function provisionNode(
  setup: RuntimeSetup = defaultRuntimeSetup,
  host: DenoHost = defaultDenoHost,
): (notFound: Error) => Promise<string> {
  return async (notFound) => {
    const root = nodeHomeRoot(host);
    if (root === undefined) throw notFound;
    const release = nodeRelease(host, hostPlatform());
    const dir = root(`v${release.version}`);
    agree(
      setup,
      `Node ${release.version}`,
      dir.path,
      notFound,
      `Node ${MIN_NODE_MAJOR} or newer`,
    );
    await setup.installNode(root, release);
    return nodeIn(dir, host);
  };
}

/**
 * A provision step for {@link "./deno_path.ts".spawnFirst}: install the
 * Deno {@link denoRelease} names into the bootstrap directory and return its
 * path.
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
    const release = denoRelease(host, hostPlatform());
    agree(
      setup,
      `Deno ${release.version.replace(/^v/, "")}`,
      bin.path,
      notFound,
    );
    await setup.installDeno(bin, release);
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
