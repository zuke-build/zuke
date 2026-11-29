// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Finding the Deno that runs a project's build.
 *
 * Every subprocess this package spawns is Deno itself: the forwarded build
 * (`deno run -A zuke.ts …`) and `zuke doc` (`deno doc <spec>`). Under
 * `deno run` the executable running this code **is** Deno, so
 * `Deno.execPath()` names it and nothing has to be looked up — a project with
 * no ambient `deno` on `PATH` still works.
 *
 * Compiled with `deno compile` it is not. There `Deno.execPath()` is the
 * compiled binary, so spawning it re-enters the CLI: `deno doc core` becomes
 * `zuke doc core`, which spawns `zuke doc core` again, and a forwarded
 * `zuke ci` becomes `zuke run -A --frozen zuke.ts ci`, whose first argument is
 * not one of the CLI's own commands and is therefore forwarded too. Neither
 * terminates, and neither reports anything: the failure is unbounded process
 * creation rather than a message. `denoExecutable` in `@zuke/core` is what
 * tells the two cases apart — the same answer the build CLI's `doc` runner and
 * the MCP registry's module launch use — so this package adds only what is its
 * own: where to look when the compiled case has to find a Deno.
 *
 * The order mirrors the launchers, which answer the same question in shell:
 * whatever `PATH` resolves first, then the bootstrap directory they install
 * into (`DENO_INSTALL`, `~/.deno` by default). A candidate is tried by
 * spawning it rather than by walking `PATH` — the same choice
 * `ToolSettings.run` makes in `@zuke/core`, which lets the OS apply `PATHEXT`
 * on Windows instead of re-implementing it here.
 *
 * @module
 */

import {
  type AbsolutePath,
  absolutePath,
  type ChildProcess,
  denoExecutable,
  EnvTasks,
  FileTasks,
  type ProcessStdio,
  ProcessTasks,
  RuntimeTasks,
} from "@zuke/core";
import { DENO_INSTALL_DOCS } from "./launcher.ts";
import { DENO_PIN } from "./deno_pin.ts";

/**
 * The environment questions Deno resolution asks, injectable so the ordering
 * is testable without a second machine.
 */
export interface DenoHost {
  /** Whether this process is a `deno compile` binary rather than Deno itself. */
  standalone(): boolean;
  /** An environment variable's value, or `undefined` when it is unset. */
  env(name: string): string | undefined;
  /** Whether this platform is Windows, where the binary is `deno.exe`. */
  windows(): boolean;
}

/** The real, `Deno`-backed {@link DenoHost}. */
export const defaultDenoHost: DenoHost = {
  standalone: () => RuntimeTasks.facts().standalone,
  env: (name) => EnvTasks.get(name),
  windows: () => RuntimeTasks.os() === "windows",
};

/** The first of `names` with a non-empty value, or `undefined` if none has one. */
export function firstSet(
  host: DenoHost,
  ...names: string[]
): string | undefined {
  for (const name of names) {
    const value = host.env(name);
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

/**
 * Deno's install directory: `DENO_INSTALL`, or `~/.deno`, where Deno's own
 * installer puts it and where `zuke` installs the pinned Deno (in `bin`).
 * `USERPROFILE` stands in for `HOME` on Windows, where `HOME` is often unset
 * outside PowerShell. `undefined` when the environment
 * names no directory the candidate can be built from — none of the three set,
 * or a value that is not an absolute path — which leaves `PATH` as the only
 * candidate rather than a crash on the way to spawning anything.
 */
export function denoInstallDir(host: DenoHost): AbsolutePath | undefined {
  return installDirFrom(host, "DENO_INSTALL", ".deno");
}

/**
 * The directory `variable` names, else `home` under the user's home
 * (`HOME`, or `USERPROFILE` on Windows). `undefined` when neither is set, or
 * the value is not an absolute path.
 */
export function installDirFrom(
  host: DenoHost,
  variable: string,
  ...home: string[]
): AbsolutePath | undefined {
  const explicit = firstSet(host, variable);
  const user = firstSet(host, "HOME", "USERPROFILE");
  try {
    if (explicit !== undefined) return absolutePath(explicit);
    if (user !== undefined) return absolutePath(user)(...home);
  } catch {
    // A relative value resolves against nothing meaningful here, and
    // `absolutePath` refuses it rather than guessing a base.
  }
  return undefined;
}

/**
 * The Deno executables to try, in order. The first is whatever
 * {@link denoExecutable} says Deno is here — the running executable under
 * `deno run`, the bare name for the OS to resolve on `PATH` when compiled —
 * and the rest is this package's own: Deno's install directory, for a `zuke`
 * that is not Deno itself (compiled, or on Node), where `PATH` may have no
 * Deno at all.
 */
export function denoCandidates(host: DenoHost = defaultDenoHost): string[] {
  const candidates = [denoExecutable(host.standalone())];
  // Under `deno run` the first candidate is the running Deno itself.
  if (candidates[0] !== "deno") return candidates;
  const install = denoInstallDir(host);
  if (install !== undefined) {
    candidates.push(install("bin", host.windows() ? "deno.exe" : "deno").path);
  }
  return candidates;
}

/**
 * The environment overlay for a spawned Deno: its own directory first on
 * `PATH`, so a CLI the build provisions with `deno install` is found by name,
 * which is what the launchers do with the same directory. A bare name carries
 * no directory to prepend, and the `PATH` that resolved it already leads
 * where it should, so it overlays nothing.
 */
export function pathWithDeno(
  command: string,
  host: DenoHost = defaultDenoHost,
): Record<string, string> {
  if (!command.includes("/") && !command.includes("\\")) return {};
  const binDir = absolutePath(command).parent().path;
  // An empty `PATH` is unset, not an entry to append to: a zero-length element
  // is the POSIX spelling of "the current directory", so joining onto one
  // would put the build's own working directory on its children's `PATH` —
  // the same reading of an empty value {@link firstSet} makes above.
  const inherited = firstSet(host, "PATH");
  const separator = host.windows() ? ";" : ":";
  return {
    PATH: inherited === undefined
      ? binDir
      : `${binDir}${separator}${inherited}`,
  };
}

/**
 * What every Deno this package spawns runs with on top of its inherited
 * environment: no update check. Deno's "A new release of Deno is available"
 * notice otherwise lands in the middle of the CLI's own output — between the
 * version lines of `zuke --version`, or above a forwarded build's first line —
 * and it is about Deno, which this command did not ask about.
 */
export const QUIET_DENO_ENV: Readonly<Record<string, string>> = {
  DENO_NO_UPDATE_CHECK: "1",
};

/** Thrown when no Deno could be found to run a build with. */
export class DenoNotFoundError extends Error {
  /** The error's name, as reported by `String(error)` and stack traces. */
  override name = "DenoNotFoundError";

  /** The executables that were looked for and not found, in the order tried. */
  readonly tried: readonly string[];

  /**
   * Build the failure from the candidates that were tried, in order.
   *
   * @param tried The executables that were looked for and not found.
   */
  constructor(tried: readonly string[]) {
    super(
      `zuke: this needs Deno, and none was found — tried ` +
        `${
          tried.join(", ")
        }. Install Deno (${DENO_INSTALL_DOCS}) and put it on PATH, or run ` +
        `zuke again and let it install Deno ${DENO_PIN.version}.`,
    );
    this.tried = tried;
  }
}

/**
 * What {@link spawnDeno} accepts: where the child runs and how its streams are
 * connected, beside the argv, which is the caller's `args`. An `env` is added
 * to the inherited environment; it can never override {@link QUIET_DENO_ENV}'s
 * update check, nor the resolved Deno's directory on `PATH`, which only this
 * function knows.
 */
export interface DenoSpawnOptions {
  /** The working directory. Omitted: this process's own. */
  cwd?: string;
  /** Variables added to the inherited environment. */
  env?: Record<string, string>;
  /** The child's stdin. Omitted: inherited. */
  stdin?: ProcessStdio;
  /** The child's stdout. Omitted: inherited. */
  stdout?: ProcessStdio;
  /** The child's stderr. Omitted: inherited. */
  stderr?: ProcessStdio;
}

/**
 * Whether `cwd` still names a directory to spawn in — vacuously true when the
 * caller named none and the child inherits this process's own.
 */
function cwdUsable(cwd: string | undefined): boolean {
  if (cwd === undefined) return true;
  try {
    return FileTasks.statSync(cwd).isDirectory;
  } catch {
    return false;
  }
}

/**
 * Spawn Deno with `args`, trying each candidate in order and skipping the ones
 * that are not installed.
 *
 * `candidates` is this loop's own seam: the list is the only thing a test has
 * to vary to reach the skip and the not-found paths, which a real machine —
 * where a bare `deno` resolves — cannot produce. The resolution it defaults to
 * is pure and takes a {@link DenoHost} instead, so each layer is injected at
 * the level it decides something.
 *
 * With `provision`, a Deno that none of the candidates is gets installed (see
 * `runtime_install.ts`) and run.
 *
 * @throws {DenoNotFoundError} when every candidate is missing and none was
 * installed.
 */
export function spawnDeno(
  args: string[],
  options: DenoSpawnOptions = {},
  candidates: readonly string[] = denoCandidates(),
  provision?: Provision,
): Promise<ChildProcess> {
  return spawnFirst(
    args,
    options,
    candidates,
    (tried) => new DenoNotFoundError(tried),
    provision,
  );
}

/**
 * Install the runtime none of the candidates was and return its executable,
 * or throw `notFound` — the error the caller would otherwise see — when it
 * may not be installed.
 */
export type Provision = (notFound: Error) => Promise<string>;

/**
 * Spawn the first of `candidates` that is installed with `args`, each with
 * {@link QUIET_DENO_ENV} and its own directory first on `PATH`; the loop
 * behind {@link spawnDeno}, shared with the Node a build file runs on. Each
 * candidate is a bare name for the OS to find on `PATH` or an absolute path,
 * as every candidate list here builds them: {@link pathWithDeno} refuses a
 * relative one.
 *
 * When none is installed, `provision` (if given) installs one, which is then
 * spawned.
 *
 * @throws the error `notFound` builds from every candidate tried, when none
 * is installed and none was provisioned.
 */
export async function spawnFirst(
  args: string[],
  options: DenoSpawnOptions,
  candidates: readonly string[],
  notFound: (tried: readonly string[]) => Error,
  provision?: Provision,
): Promise<ChildProcess> {
  const tried: string[] = [];
  for (const command of candidates) {
    tried.push(command);
    // A path that is not there is skipped before spawning: Windows reports
    // spawning one as an error that is not a plain "not found".
    const isPath = command.includes("/") || command.includes("\\");
    if (isPath && !(await FileTasks.exists(command))) continue;
    try {
      const child = ProcessTasks.spawn(command, (s) => {
        s.args(...args);
        if (options.cwd !== undefined) s.cwd(options.cwd);
        if (options.stdin !== undefined) s.stdin(options.stdin);
        if (options.stdout !== undefined) s.stdout(options.stdout);
        if (options.stderr !== undefined) s.stderr(options.stderr);
        const env = {
          ...options.env,
          ...QUIET_DENO_ENV,
          ...pathWithDeno(command),
        };
        for (const [name, value] of Object.entries(env)) s.env(name, value);
        return s;
      });
      // On Node a command that cannot start throws nothing: the child has no
      // process, and its status rejects with why.
      if (child.pid === -1) await child.status;
      return child;
    } catch (error) {
      // Not installed here; the next candidate may be. Anything else — a
      // permission denial, a directory where the binary should be — is the
      // caller's to see rather than a reason to keep looking. `spawn` reports
      // a `cwd` that is gone as `NotFound` as well, and no other runtime would
      // fix that: telling the user to install one they already have would
      // send them somewhere the problem is not.
      if (!FileTasks.isNotFound(error)) throw error;
      if (!cwdUsable(options.cwd)) throw error;
    }
  }
  const missing = notFound(tried);
  if (provision === undefined) throw missing;
  return spawnFirst(args, options, [await provision(missing)], notFound);
}
