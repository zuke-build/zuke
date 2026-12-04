// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Install a CLI from a release download so a build can prepare its own
 * environment — fetch the binary one of Zuke's tool wrappers drives, then point
 * the wrapper at it with `.toolPath(...)`.
 *
 * {@link installRelease} resolves a per-platform URL, downloads it (reusing
 * {@link httpDownload}), unpacks a `.tar.gz` (reusing {@link extractTarGzip}), a
 * `.tar.xz` ({@link extractTarXz}) or a `.zip` ({@link extractZip}) or takes a
 * raw single binary, drops it
 * into a directory, marks it executable, and returns its {@link AbsolutePath}.
 * {@link installTree} is its multi-file sibling: it keeps the whole extracted
 * tree (symlinks included) for a runtime like Node.js that ships several bins.
 *
 * ```ts
 * import { installRelease } from "@zuke/core";
 * import { CmdTasks } from "@zuke/cmd";
 *
 * const bin = await installRelease({
 *   name: "helm",
 *   destDir: ".zuke/bin",
 *   archive: "tar.gz",
 *   binaryPath: "linux-amd64/helm",
 *   url: ({ os, arch }) =>
 *     `https://get.helm.sh/helm-v3.14.0-${os}-${
 *       arch === "aarch64" ? "arm64" : "amd64"
 *     }.tar.gz`,
 * });
 * await CmdTasks.exec(String(bin), (s) => s.args("version"));
 * ```
 *
 * @module
 */

import {
  chmod,
  copyFile,
  makeTempDir,
  mkdirRecursive,
  readFile,
  remove,
  rename,
  writeFile,
} from "./fs.ts";
import { httpDownload } from "./http.ts";
import { defaultStateHost } from "./state/store.ts";
import { type FileMutex, withFileMutex } from "./state/mutex.ts";
import {
  type ExtractOptions,
  extractTarGzip,
  extractTarXz,
  extractZip,
} from "./compression.ts";
import {
  type AbsolutePath,
  absolutePath,
  type PathLike,
  resolveDir,
} from "./path.ts";
import {
  delay,
  isBusy,
  isNotFound,
  isPermissionDenied,
  messageOf,
  readFileOrNull,
  sha256Hex,
  statOrNull,
} from "./internal.ts";
import {
  type Architecture,
  hostArch,
  type OperatingSystem,
  operatingSystem,
} from "./host.ts";

/** The host identity: a Zuke {@link OperatingSystem} and {@link Architecture}. */
export interface InstallPlatform {
  /** The operating system (normalised: `macos`, not `darwin`). */
  os: OperatingSystem;
  /** The CPU architecture. */
  arch: Architecture;
}

/**
 * A platform with helpers to name it the way a tool's downloads do. `osLabel`
 * and `archLabel` map the `os`/`arch` to a tool's own naming, falling back to
 * the value itself for anything not in the alias map — so a `url` callback reads
 * `p.osLabel({ macos: "darwin" })` (for a tool that spells macOS "darwin")
 * instead of a hand-written `os === …` ternary. This is what the
 * {@link InstallReleaseOptions.url} and {@link InstallReleaseOptions.checksum}
 * callbacks receive.
 */
export interface Platform extends InstallPlatform {
  /** The OS named for downloads: `aliases[os]`, else the {@link InstallPlatform.os} itself. */
  osLabel(aliases?: Partial<Record<OperatingSystem, string>>): string;
  /** The arch named for downloads: `aliases[arch]`, else the {@link InstallPlatform.arch} itself. */
  archLabel(aliases?: Partial<Record<Architecture, string>>): string;
}

/** Enrich `{ os, arch }` into a {@link Platform} with naming helpers. */
function platformOf(data: InstallPlatform): Platform {
  return {
    os: data.os,
    arch: data.arch,
    osLabel: (aliases) => aliases?.[data.os] ?? data.os,
    archLabel: (aliases) => aliases?.[data.arch] ?? data.arch,
  };
}

/**
 * The current host's {@link Platform} (from the runtime, with the OS
 * normalised) — the analogue of {@link "./host.ts".isCI} for "what machine am I
 * running on". Its `os` is a Zuke {@link OperatingSystem} (`macos`, not
 * `darwin`); use the `osLabel`/`archLabel` helpers to name it for a download URL.
 *
 * ```ts
 * const p = hostPlatform();
 * p.os;                                          // "linux" | "macos" | "windows"
 * const cpu = p.archLabel({ x86_64: "amd64", aarch64: "arm64" });
 * ```
 */
export function hostPlatform(): Platform {
  return platformOf({ os: operatingSystem(), arch: hostArch() });
}

/** A download function: fetch `url` into the file at `dest`. */
export type DownloadFn = (url: string, dest: PathLike) => Promise<void>;

/** A packed download format, unpacked after the checksum is verified. */
export type ArchiveFormat = "tar.gz" | "tar.xz" | "zip";

/** The extractor for each {@link ArchiveFormat}. */
const EXTRACTORS: Record<
  ArchiveFormat,
  (src: PathLike, destDir: PathLike, options?: ExtractOptions) => Promise<void>
> = { "tar.gz": extractTarGzip, "tar.xz": extractTarXz, zip: extractZip };

/**
 * How a downloaded artifact is treated: `"raw"` is the binary itself, an
 * {@link ArchiveFormat} is unpacked and one path taken from inside.
 */
export type DownloadFormat = "raw" | ArchiveFormat;

/** Options for {@link installRelease}. */
export interface InstallReleaseOptions {
  /** The tool name; also the installed binary's filename (`.exe` on Windows). */
  name: string;
  /** Resolve the download URL for the target {@link Platform}. */
  url: (platform: Platform) => string;
  /** The directory to install the binary into (created if missing). */
  destDir: PathLike;
  /**
   * The download format. `"raw"` (default) treats the download as the binary
   * itself; `"tar.gz"`, `"tar.xz"` and `"zip"` unpack it and take
   * {@link binaryPath} from inside. Many release assets ship one or the other.
   *
   * Like {@link url} and {@link checksum} this accepts a resolver, because the
   * format is routinely per-platform: a Go or Rust project typically publishes
   * `.tar.gz` for Linux and macOS and `.zip` for Windows. Pass
   * `(p) => p.os === "windows" ? "zip" : "tar.gz"` rather than declaring one
   * format that is wrong on a third of the platforms.
   */
  archive?: DownloadFormat | ((platform: Platform) => DownloadFormat);
  /**
   * For a packed archive, the binary's path within the archive.
   * Defaults to {@link name}.
   *
   * Also resolver-friendly, for the same reason: the same release usually names
   * the binary `tool` inside its Unix archive and `tool.exe` inside its Windows
   * one, so `(p) => p.os === "windows" ? "tool.exe" : "tool"` is the common
   * shape. (The *installed* filename gets its `.exe` automatically — this is the
   * path to copy **out of** the archive.)
   */
  binaryPath?: string | ((platform: Platform) => string);
  /**
   * The platform to resolve the URL for. Defaults to {@link hostPlatform}.
   * Override it to install a foreign binary or to unit-test URL resolution.
   */
  platform?: InstallPlatform;
  /**
   * The download implementation. Defaults to {@link httpDownload}; override it
   * to unit-test without network access.
   */
  download?: DownloadFn;
  /**
   * The expected **SHA-256** (hex) of the downloaded artifact — the `.tar.gz`
   * for an archive, or the binary itself for a `"raw"` download; this is what
   * release pages publish as the checksum. When set, the download is verified
   * against it (a mismatch throws and nothing is installed) and the checksum
   * doubles as a **cache key**: a prior install whose recorded checksum matches
   * is reused without downloading again. Omit it and the tool is downloaded
   * every time and not verified.
   *
   * Because {@link url} resolves a different artifact per platform, each has its
   * own hash — so pass a resolver `(platform) => string` (like `url`) to pin a
   * checksum per platform, or a plain string when a single artifact is installed.
   */
  checksum?: string | ((platform: Platform) => string);
}

/** The marker file recording the verified checksum of an installed tool. */
function markerPath(target: AbsolutePath): string {
  return `${String(target)}.install.json`;
}

/** A cached install's recorded provenance, stored beside the binary. */
interface InstallMarker {
  /** The declared download checksum this install satisfied — the version key. */
  checksum: string;
  /** SHA-256 of the installed binary, re-checked on reuse to detect tampering. */
  binary: string;
}

/** Parse a marker file's JSON, or `null` if it is absent or malformed. */
function parseMarker(text: string | null): InstallMarker | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === "object" && parsed !== null &&
      "checksum" in parsed && typeof parsed.checksum === "string" &&
      "binary" in parsed && typeof parsed.binary === "string"
    ) {
      return { checksum: parsed.checksum, binary: parsed.binary };
    }
  } catch {
    // A corrupt marker is treated as no marker — the tool just re-installs.
  }
  return null;
}

/**
 * Whether `target` is a valid cache hit for `checksum`. The recorded install
 * must have satisfied the same checksum (so a version bump misses), **and** the
 * binary on disk must still hash to what was installed — so a swapped or
 * corrupted binary in a shared cache directory is re-downloaded, never silently
 * reused. For a `raw` download the checksum *is* the binary's hash, so the
 * binary is compared with the declared checksum rather than with the marker,
 * which anyone who can swap the binary can rewrite too.
 */
async function cachedInstall(
  target: AbsolutePath,
  checksum: string,
  raw: boolean,
): Promise<boolean> {
  const recorded = await readFileOrNull(markerPath(target));
  const marker = parseMarker(
    recorded === null ? null : new TextDecoder().decode(recorded),
  );
  if (marker === null || marker.checksum !== checksum) return false;
  const binary = await readFileOrNull(String(target));
  if (binary === null) return false;
  return await sha256Hex(binary) === (raw ? checksum : marker.binary);
}

/** Record a verified install so {@link cachedInstall} can re-check it later. */
async function writeMarker(
  target: AbsolutePath,
  checksum: string,
): Promise<void> {
  const binary = await sha256Hex(await readFile(String(target)));
  await writeFile(
    markerPath(target),
    `${JSON.stringify({ checksum, binary })}\n`,
  );
}

/**
 * Resolve the expected checksum for `platform` (a literal or a resolver) and
 * validate its shape. `installRelease` only computes SHA-256, so a checksum that
 * isn't 64 hex characters could never match — reject it up front with an
 * actionable message rather than a confusing "mismatch" (or, for a resolver that
 * returns nothing for the platform, a bare `TypeError`).
 */
/**
 * Resolve a value that may be declared per-platform — the shape `archive` and
 * `binaryPath` share with {@link InstallReleaseOptions.url}. A plain value is
 * used as-is; a resolver is called with the target platform.
 */
function forPlatform<T extends string>(
  value: T | ((platform: Platform) => T),
  platform: Platform,
): T {
  return typeof value === "function" ? value(platform) : value;
}

function resolveChecksum(
  checksum: InstallReleaseOptions["checksum"],
  platform: Platform,
): string | undefined {
  if (checksum === undefined) return undefined;
  const value = typeof checksum === "function" ? checksum(platform) : checksum;
  if (typeof value !== "string" || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(
      `invalid checksum for ${platform.os}/${platform.arch}: expected a ` +
        `64-character hex SHA-256, got ${
          JSON.stringify(value)
        }. Use the SHA-256 ` +
        `the tool's release publishes for this platform.`,
    );
  }
  return value.toLowerCase();
}

/** Verify `bytes` hash to `checksum`, throwing a descriptive error otherwise. */
async function verifyChecksum(
  name: string,
  bytes: Uint8Array,
  checksum: string,
): Promise<void> {
  const actual = await sha256Hex(bytes);
  if (actual !== checksum) {
    throw new Error(
      `checksum mismatch for "${name}": expected ${checksum}, got ${actual}. ` +
        `The download may be corrupt or tampered with; nothing was installed.`,
    );
  }
}

/** A sibling path of `path` for building its replacement, unique per call. */
function partialPath(path: string): string {
  return `${path}.partial-${crypto.randomUUID()}`;
}

/**
 * The lock `<final>.lock` an installer holds while it checks, replaces and
 * marks the installed `kind` at `final`, so no other installer of the same
 * path does any of that in between.
 */
function installMutex(final: AbsolutePath, kind: "binary" | "tree"): FileMutex {
  return {
    host: defaultStateHost,
    marker: `${final.path}.lock`,
    scope: "install",
    subject: `the ${kind} ${final.path}`,
  };
}

/** How many times a move refused because the target is in use is tried. */
const MOVE_ATTEMPTS = 5;

/** The pause before the first retry of a refused move, doubled each time. */
const MOVE_BACKOFF_MS = 10;

/**
 * Whether the file at `final` holds exactly the bytes of `partial`: another
 * installer already placed the binary this one built and verified. A `final`
 * that is missing or cannot be read (still being replaced, or not a file) does
 * not.
 */
async function sameBytes(partial: string, final: string): Promise<boolean> {
  try {
    const placed = await readFileOrNull(final);
    return placed !== null &&
      await sha256Hex(placed) === await sha256Hex(await readFile(partial));
  } catch {
    return false;
  }
}

/**
 * Move the finished binary `partial` onto `final`. A rename replaces a file
 * atomically, so a reader sees the old binary or the new one, never a
 * partial. If a valid copy is already there (another process won the race) it
 * is kept and `partial` is left for the caller to discard. A failed move is
 * forgiven when `valid` now holds or when `final` already has `partial`'s
 * exact bytes — on Windows a concurrent installer that has just placed the
 * same binary, and is still reading it to write its marker, makes the rename
 * fail with `EPERM`. A move refused because the target is in use
 * (`EPERM`/`EACCES`/`EBUSY`) is retried briefly; any other failure, or one that
 * outlasts the retries, is rethrown. `move` is the rename, injectable for
 * tests.
 */
export async function moveFileInto(
  partial: string,
  final: string,
  valid: () => Promise<boolean>,
  move: (from: string, to: string) => Promise<void> = rename,
): Promise<void> {
  if (await valid()) return;
  for (let attempt = 1;; attempt++) {
    try {
      await move(partial, final);
      return;
    } catch (error) {
      // A check that itself fails vouches for nothing, and must not hide the
      // refusal being judged.
      const placed = await valid().catch(() => false) ||
        await sameBytes(partial, final);
      if (placed) return;
      const inUse = isPermissionDenied(error) || isBusy(error);
      if (!inUse || attempt === MOVE_ATTEMPTS) throw error;
      await delay(MOVE_BACKOFF_MS * 2 ** (attempt - 1));
    }
  }
}

/**
 * Move the finished tree `partial`, marker included, onto `final`, holding
 * `<final>.lock` so no other installer of the same tree checks or moves it in
 * between. The tree already there is kept when `keep`, asked inside the lock,
 * says so (a valid pinned tree, or one another installer published during an
 * unpinned install). Otherwise the old tree is renamed aside, not
 * removed in place, the new one renamed in, and only then the old one
 * removed; a failed rename puts the old one back. An old tree that cannot be
 * moved aside (Windows, a running binary in it) fails the install. If both
 * the publish and the move back fail, the old tree is kept aside and the error
 * names where. `move` is the rename, injectable for tests. With no
 * checksum nothing vouches for an existing tree, so a later install replaces
 * it, and a process reading that tree can miss it for the instant between the
 * two renames; a pinned tree is never replaced while valid.
 */
export function moveTreeInto(
  partial: string,
  final: AbsolutePath,
  keep: () => Promise<boolean>,
  move: (from: string, to: string) => Promise<void> = rename,
): Promise<void> {
  return withFileMutex(installMutex(final, "tree"), async () => {
    if (await keep()) return;
    const aside = `${final.path}.old-${crypto.randomUUID()}`;
    let movedAside = false;
    try {
      await move(final.path, aside);
      movedAside = true;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    try {
      await move(partial, final.path);
    } catch (error) {
      if (movedAside) {
        try {
          await move(aside, final.path);
        } catch (restore) {
          // The old tree is the last good install: keep it, and say where.
          throw new Error(
            `install: could not publish ${final.path} (${
              messageOf(error)
            }), nor move the old tree back (${messageOf(restore)}); ` +
              `it is kept at ${aside}`,
          );
        }
      }
      throw error;
    }
    // Only once the new tree is in place is the old one gone for good.
    if (movedAside) await remove(aside, true).catch(() => {});
  });
}

/**
 * Download and install a release binary, returning its {@link AbsolutePath}.
 * The path is ready to hand to a wrapper's `.toolPath(...)` (or `CmdTasks`).
 *
 * With a {@link InstallReleaseOptions.checksum}, the download is verified before
 * anything is installed, and a matching prior install is reused without
 * downloading again — so pinning a checksum makes the install both **hermetic**
 * (tamper-evident) and **cached**.
 */
export async function installRelease(
  options: InstallReleaseOptions,
): Promise<AbsolutePath> {
  const platform = options.platform !== undefined
    ? platformOf(options.platform)
    : hostPlatform();
  const download = options.download ?? httpDownload;
  const checksum = resolveChecksum(options.checksum, platform);

  const dir = resolveDir(String(options.destDir));
  const onWindows = platform.os === "windows";
  const fileName = onWindows && !options.name.endsWith(".exe")
    ? `${options.name}.exe`
    : options.name;
  const target = dir(fileName);

  const archive = forPlatform(options.archive ?? "raw", platform);
  // Cache hit: a prior install verified against the same checksum is reused.
  if (
    checksum !== undefined &&
    await cachedInstall(target, checksum, archive === "raw")
  ) {
    return target;
  }

  const url = options.url(platform);
  await mkdirRecursive(String(dir));

  // Build the binary beside the target and rename it in, so an interrupted
  // install never leaves a partial file at the final path.
  const partial = partialPath(String(target));
  try {
    if (archive !== "raw") {
      const scratch = await makeTempDir();
      try {
        const archivePath = `${scratch}/download.${archive}`;
        await download(url, archivePath);
        if (checksum !== undefined) {
          await verifyChecksum(
            options.name,
            await readFile(archivePath),
            checksum,
          );
        }
        const unpacked = `${scratch}/unpacked`;
        await EXTRACTORS[archive](archivePath, unpacked);
        const inArchive = forPlatform(
          options.binaryPath ?? options.name,
          platform,
        );
        await copyFile(`${unpacked}/${inArchive}`, partial);
      } finally {
        await remove(scratch, true);
      }
    } else {
      await download(url, partial);
      if (checksum !== undefined) {
        await verifyChecksum(options.name, await readFile(partial), checksum);
      }
    }
    if (!onWindows) await chmod(partial, 0o755);
    // Holding the binary's lock, move it in and record the checksum and the
    // installed binary's own hash, so a later run can skip the download only
    // when the binary on disk still matches. Under the lock no concurrent
    // installer renames onto the target while this one reads it for the
    // marker, which Windows refuses.
    await withFileMutex(installMutex(target, "binary"), async () => {
      await moveFileInto(
        partial,
        String(target),
        async () =>
          checksum !== undefined &&
          await cachedInstall(target, checksum, archive === "raw"),
      );
      if (checksum !== undefined) await writeMarker(target, checksum);
    });
  } finally {
    await remove(partial, true).catch(() => {});
  }
  return target;
}

/**
 * The marker file recording the checksum an installed tree satisfied. It lives
 * inside the tree, so a tree and its marker land, move aside and disappear in
 * one rename: a tree is never seen without the marker it was installed with.
 */
function treeMarkerPath(treeRoot: AbsolutePath): string {
  return String(treeRoot(".zuke-tree.json"));
}

/**
 * Whether `treeRoot` is a valid cache hit for `checksum`: the recorded install
 * satisfied the same checksum, and every declared bin is still present. Unlike a
 * single-binary install, a tree is not re-hashed file-by-file — the pinned
 * archive checksum is the integrity boundary, and a present-bins check catches a
 * half-deleted directory. (caveat: no whole-tree re-hash; the download's
 * checksum already gates integrity, re-verify by re-pinning a new checksum.)
 */
async function cachedTree(
  treeRoot: AbsolutePath,
  checksum: string,
  bins: readonly string[],
): Promise<boolean> {
  const recorded = await readFileOrNull(treeMarkerPath(treeRoot));
  if (recorded === null) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(recorded));
  } catch {
    return false; // a corrupt marker is treated as no marker — re-install.
  }
  if (
    typeof parsed !== "object" || parsed === null ||
    !("checksum" in parsed) || parsed.checksum !== checksum
  ) {
    return false;
  }
  for (const bin of bins) {
    if (await statOrNull(String(treeRoot(...bin.split("/")))) === null) {
      return false;
    }
  }
  return true;
}

/** Options for {@link installTree}. */
export interface InstallTreeOptions {
  /** The tool name; the extracted tree lands in `<destDir>/<name>`. */
  name: string;
  /** Resolve the download URL for the target {@link Platform}. */
  url: (platform: Platform) => string;
  /** The directory the tree is installed under (created if missing). */
  destDir: PathLike;
  /**
   * The archive format — a multi-file runtime always ships packed. Accepts a
   * per-platform resolver for the usual `.tar.gz` on Unix / `.zip` on Windows
   * split (see {@link InstallReleaseOptions.archive}); `"tar.xz"` covers the
   * Flutter SDK and Zig, which ship only that.
   */
  archive: ArchiveFormat | ((platform: Platform) => ArchiveFormat);
  /**
   * Leading path components to drop while unpacking (tar's `--strip-components`).
   * A release tarball wraps everything in a `tool-v1.2.3/` directory, so `1`
   * unwraps it; {@link bins} and the returned tree root are then relative to the
   * stripped tree. Defaults to `0`.
   */
  strip?: number;
  /**
   * Paths (relative to the stripped tree root) to mark executable on POSIX — a
   * runtime's `bin/node`, `bin/npm`, … Extraction keeps the archive's mode
   * bits, so this is a fallback for an archive that ships a binary without the
   * executable bit. Chmod follows a symlink to its real target, so listing
   * a symlinked bin makes the script it points at executable too.
   */
  bins?: readonly string[];
  /** The platform to resolve for. Defaults to {@link hostPlatform}. */
  platform?: InstallPlatform;
  /** The download implementation. Defaults to {@link httpDownload}; a test seam. */
  download?: DownloadFn;
  /**
   * The expected **SHA-256** (hex) of the downloaded archive — verified before
   * anything is unpacked, and used as the cache key (see
   * {@link InstallReleaseOptions.checksum}). Omit it and the tree is downloaded
   * every time and not verified.
   */
  checksum?: string | ((platform: Platform) => string);
}

/**
 * Download and unpack a **whole archive tree** — a multi-file runtime such as
 * Node.js, which ships `bin/node`, `bin/npm`, `bin/npx`, and
 * `lib/node_modules/**` in one tarball — and return the {@link AbsolutePath} of
 * its (stripped) root. `installRelease` extracts a single binary; `installTree`
 * keeps the entire directory, symlinks included.
 *
 * Because {@link AbsolutePath} is callable, the root doubles as an accessor:
 * `root("bin", "node")` is the node binary and `root("bin")` is the directory to
 * put on `PATH` (with `prependPath`). Files keep the archive's permission bits;
 * declared {@link InstallTreeOptions.bins} are also marked executable on POSIX,
 * as a fallback. With a {@link InstallTreeOptions.checksum} the
 * archive is verified before unpacking and a matching prior install is reused.
 */
export async function installTree(
  options: InstallTreeOptions,
): Promise<AbsolutePath> {
  const platform = options.platform !== undefined
    ? platformOf(options.platform)
    : hostPlatform();
  const download = options.download ?? httpDownload;
  const checksum = resolveChecksum(options.checksum, platform);
  const root = resolveDir(String(options.destDir));
  const treeRoot = root(options.name);
  const bins = options.bins ?? [];

  // Cache hit: a prior install verified against the same checksum, bins intact.
  if (checksum !== undefined && await cachedTree(treeRoot, checksum, bins)) {
    return treeRoot;
  }

  // With no checksum, a tree that appears while this one downloads was
  // published by another installer and is kept. A pinned install keeps only a
  // tree its checksum validates: anything else (a cache restore, another pin)
  // is not proven to be what was asked for.
  const fresh = checksum === undefined &&
    await statOrNull(treeRoot.path) === null;
  const url = options.url(platform);
  const archive = forPlatform(options.archive, platform);
  const scratch = await makeTempDir();
  const partial = partialPath(String(treeRoot));
  try {
    const archivePath = `${scratch}/download.${archive}`;
    await download(url, archivePath);
    if (checksum !== undefined) {
      await verifyChecksum(
        options.name,
        await readFile(archivePath),
        checksum,
      );
    }
    // Unpack beside the final tree and swap it in, so an interrupted install
    // never leaves a partial tree at the final path.
    await mkdirRecursive(partial);
    await EXTRACTORS[archive](archivePath, partial, { strip: options.strip });
    // Extraction keeps the archive's mode bits; the declared bins are a
    // fallback for an archive that ships them without the executable bit,
    // skipped for a Windows target, whose `.exe`/`.cmd` bins need no POSIX mode
    // (mirrors installRelease, and keeps the skip branch testable via `platform`).
    if (platform.os !== "windows") {
      for (const bin of bins) {
        await chmod(`${partial}/${bin}`, 0o755);
      }
    }
    // A marker only ever comes from this install, after its checksum passed:
    // one shipped inside the archive is removed, or an unpinned archive could
    // vouch for itself to a later pinned install of a known checksum.
    const marker = treeMarkerPath(absolutePath(partial));
    await remove(marker, false).catch((error: unknown) => {
      if (!isNotFound(error)) throw error;
    });
    // The marker goes in with the tree, so the tree is valid the moment it
    // lands and no other installer mistakes it for a stale one.
    if (checksum !== undefined) {
      await writeFile(marker, `${JSON.stringify({ checksum })}\n`);
    }
    await moveTreeInto(
      partial,
      treeRoot,
      async () =>
        checksum === undefined
          // Unpinned: a tree that appeared since this install began was
          // published by another installer meanwhile.
          ? fresh && await statOrNull(treeRoot.path) !== null
          : await cachedTree(treeRoot, checksum, bins),
    );
  } finally {
    await remove(scratch, true);
    await remove(partial, true).catch(() => {});
  }
  return treeRoot;
}
