// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Install the Claude Code CLI from its native release, the binary Claude
 * Code's own installer downloads, rather than from npm. Nothing runs at install
 * time: there are no lifecycle scripts, only a download checked against a
 * SHA-256 before it is installed.
 *
 * @module
 */

import {
  type AbsolutePath,
  DEFAULT_TOOLS_DIR,
  type DownloadFn,
  hostPlatform,
  httpJson,
  type InstallPlatform,
  type PathLike,
  ToolTasks,
} from "@zuke/core";
import type { Configure } from "@zuke/core/tooling";

/** Where Claude Code's native releases are published. */
export const CLAUDE_RELEASES_URL =
  "https://downloads.claude.ai/claude-code-releases";

/** An exact release version, the only kind an install pins to. */
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$/;

/** A SHA-256 in hex, the form the release manifest records. */
const SHA256 = /^[a-f0-9]{64}$/;

/**
 * Fetches a release's `manifest.json` and returns it parsed: an HTTPS fetch
 * in production, a fake in tests.
 */
export type ManifestFetcher = (url: string) => Promise<unknown>;

/** The release's names for each operating system. */
const OS_NAMES: Readonly<Record<InstallPlatform["os"], string>> = {
  linux: "linux",
  macos: "darwin",
  windows: "win32",
};

/** The release's names for each CPU architecture. */
const ARCH_NAMES: Readonly<Record<InstallPlatform["arch"], string>> = {
  x86_64: "x64",
  aarch64: "arm64",
};

/**
 * The release's name for a platform, as the manifest and the download paths
 * spell it: `linux-x64`, `darwin-arm64`, `win32-x64`. The release's musl
 * builds are not chosen: a musl Linux gets the glibc binary.
 */
function releasePlatform(platform: InstallPlatform): string {
  return `${OS_NAMES[platform.os]}-${ARCH_NAMES[platform.arch]}`;
}

/** The platform's checksum in a parsed manifest, or `undefined`. */
function manifestChecksum(manifest: unknown, key: string): string | undefined {
  if (typeof manifest !== "object" || manifest === null) return undefined;
  if (!("platforms" in manifest)) return undefined;
  const platforms = manifest.platforms;
  if (typeof platforms !== "object" || platforms === null) return undefined;
  if (!(key in platforms)) return undefined;
  const entry: unknown = Object.getOwnPropertyDescriptor(platforms, key)
    ?.value;
  if (typeof entry !== "object" || entry === null) return undefined;
  if (!("checksum" in entry)) return undefined;
  const checksum = entry.checksum;
  return typeof checksum === "string" && SHA256.test(checksum)
    ? checksum
    : undefined;
}

/**
 * Fluent settings for {@link ClaudeTasks.install}: the release to install and
 * where to put it. {@link version} is required.
 */
export class ClaudeInstallSettings {
  /** The exact release to install. Set by {@link version}. */
  version_?: string;
  /** The install directory. Set by {@link destDir}. */
  destDir_?: PathLike;
  /** Pinned SHA-256s, by platform name. Set by {@link checksums}. */
  checksums_?: Readonly<Record<string, string>>;
  /** The platform to install for. Set by {@link platform}. */
  platform_?: InstallPlatform;
  /** The downloader. Set by {@link download}. */
  download_?: DownloadFn;
  /** The manifest fetcher. Set by {@link fetchManifest}. */
  fetchManifest_?: ManifestFetcher;

  /**
   * The exact release, such as `"2.1.337"`. A channel such as `latest` is
   * refused: a build installs the same CLI every time it runs.
   */
  version(version: string): this {
    this.version_ = version;
    return this;
  }

  /**
   * The directory to install `claude` into. Defaults to a per-version
   * directory under `.zuke/tools`, so two versions never share a path.
   */
  destDir(dir: PathLike): this {
    this.destDir_ = dir;
    return this;
  }

  /**
   * Pin the binary's SHA-256 for each platform, keyed by the release's
   * platform name (`linux-x64`, `darwin-arm64`, `win32-x64`, …). With a pin
   * the release manifest is not fetched, so the integrity check does not
   * rest on the download host. Without one, the checksum the release's
   * `manifest.json` records is used; a platform missing from the pins is
   * refused, never installed unchecked.
   */
  checksums(byPlatform: Readonly<Record<string, string>>): this {
    this.checksums_ = byPlatform;
    return this;
  }

  /** Install for this platform rather than the host's. */
  platform(platform: InstallPlatform): this {
    this.platform_ = platform;
    return this;
  }

  /** Override the downloader (an HTTPS download by default; a test seam). */
  download(fn: DownloadFn): this {
    this.download_ = fn;
    return this;
  }

  /** Override how the release manifest is fetched (a test seam). */
  fetchManifest(fn: ManifestFetcher): this {
    this.fetchManifest_ = fn;
    return this;
  }
}

/**
 * The checksum to verify the download against: the pinned one, or the
 * manifest's. Throws when there is none, so nothing is installed unverified.
 */
async function resolveChecksum(
  settings: ClaudeInstallSettings,
  version: string,
  key: string,
): Promise<string> {
  if (settings.checksums_ !== undefined) {
    const pinned = settings.checksums_[key];
    if (pinned === undefined || !SHA256.test(pinned)) {
      throw new Error(
        `Claude Code ${version}: no pinned SHA-256 for ${key}.`,
      );
    }
    return pinned;
  }
  const fetch = settings.fetchManifest_ ?? ((url: string) => httpJson(url));
  const checksum = manifestChecksum(
    await fetch(`${CLAUDE_RELEASES_URL}/${version}/manifest.json`),
    key,
  );
  if (checksum === undefined) {
    throw new Error(
      `Claude Code ${version}: the release manifest has no SHA-256 for ${key}.`,
    );
  }
  return checksum;
}

/**
 * Install the Claude Code CLI release the settings name and resolve to the
 * `claude` binary's path. A cached install verified against the same checksum
 * is reused without downloading again.
 */
export async function installClaude(
  configure: Configure<ClaudeInstallSettings>,
): Promise<AbsolutePath> {
  const settings = configure(new ClaudeInstallSettings());
  const version = settings.version_;
  if (version === undefined || !VERSION.test(version)) {
    throw new Error(
      `Claude Code install needs an exact .version(...), not ${
        JSON.stringify(version)
      }.`,
    );
  }
  const platform = settings.platform_ ?? hostPlatform();
  const key = releasePlatform(platform);
  const checksum = await resolveChecksum(settings, version, key);
  return await ToolTasks.install((s) => {
    s.name("claude")
      // Windows' build is published as `claude.exe`, every other one as `claude`.
      .url(() =>
        `${CLAUDE_RELEASES_URL}/${version}/${key}/${
          platform.os === "windows" ? "claude.exe" : "claude"
        }`
      )
      .destDir(settings.destDir_ ?? `${DEFAULT_TOOLS_DIR}/claude-${version}`)
      .checksum(checksum)
      .platform(platform);
    return settings.download_ !== undefined
      ? s.download(settings.download_)
      : s;
  });
}
