// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Forwarding a build command from the global `zuke` to the project's build.
 *
 * The global command owns only `setup`, `import`, `doc` and `upgrade`.
 * Everything else — `zuke ci`, `zuke --list`, `zuke graph`, `zuke mcp` —
 * belongs to the build in the current project, so `main` forwards it: it
 * walks up from the working directory to the nearest `zuke.json` (the
 * repository-root marker `zuke setup` writes), then runs the build file it
 * names from that root, stdio inherited — `node <build>` for a build on Node,
 * `deno run -A <build>` (with `--frozen` once a `deno.lock` exists) for one on
 * Deno. The runtime is found on `PATH`, or where `zuke` installs its pinned
 * release, and installed there when it is missing (`runtime_install.ts`), and
 * a Node project's dependencies are installed when they are missing or out of
 * date (`node_modules.ts`). That is everything the project's launcher scripts
 * do, so `zuke` needs none of them to run the build.
 *
 * Discovery has a trust gate, because it runs code the caller never named:
 * a `zuke.json` planted in a shared parent (`/tmp`, a shared checkout tree)
 * would otherwise have `zuke ci` in any directory below it run a stranger's
 * `zuke.ts` with `-A`. So, as git's `safe.directory` does, a build is refused
 * when its root directory is owned by another user or is world-writable (so
 * anyone could have planted the files in it). Deno then does a walk of its
 * own — it discovers `deno.json` and `package.json` in the root's ancestors,
 * and an import map planted there rewrites what `zuke.ts` imports — and npm
 * one of its own, to the workspace whose `package-lock.json` and `.npmrc` it
 * installs a member from. So the gate also refuses any such ancestor file
 * owned by another user. The error names what was refused and how to go on:
 * fix the ownership. Where the platform has no file ownership to compare
 * (Windows), the gate is inert. A
 * root named in {@link LAUNCHER_ROOT_ENV}, by the script that started this
 * `zuke` from inside it, is not judged: starting it there was the explicit
 * act.
 *
 * A build another SDK hosts (a `zuke.json` and no `zuke.ts`) needs nothing
 * from Deno's stack. The standalone binary runs it on its built-in engine,
 * and refuses a pin that engine cannot serve, saying how to get a `zuke` that
 * serves it; it never falls back to Deno.
 *
 * Locating and planning are pure given a probe, so the routing is
 * unit-testable; the spawn goes through the injectable {@link BuildRunner}.
 *
 * @module
 */

import {
  type AbsolutePath,
  absolutePath,
  type ChildProcess,
  CONFIG_FILE,
  EnvTasks,
  FileTasks,
  type PathInfo,
  ProcessTasks,
  type RuntimeFacts,
  RuntimeTasks,
} from "@zuke/core";
import { denoSupportNotice, noLockNotice } from "./launcher.ts";
import { BINARY_INSTALL_DOCS } from "./binary_pin.ts";
import { BUILD_FILE, buildFileNamed } from "./build_file.ts";
import { type ProjectRuntime, runtimeNamed } from "./runtime_field.ts";
import {
  denoCandidates,
  type DenoSpawnOptions,
  QUIET_DENO_ENV,
  spawnDeno,
  spawnFirst,
} from "./deno_path.ts";
import { NodeNotFoundError, resolveNode } from "./node_path.ts";
import {
  installDependencies,
  neededInstall,
  NPM_LOCK_FILE,
} from "./node_modules.ts";
import { holdingSignals } from "./signals.ts";
import {
  defaultRuntimeSetup,
  provisionDeno,
  provisionNode,
  type RuntimeSetup,
} from "./runtime_install.ts";
import { EMBEDDED_ENGINE_ENV, type EmbeddedEngine } from "./embedded_engine.ts";

/**
 * Deno's own config files, in the order it prefers them: a `deno.json` wins
 * over a `deno.jsonc` beside it.
 */
export const DENO_CONFIG_FILES = ["deno.json", "deno.jsonc"] as const;

/** The lockfile whose presence turns on `--frozen`, as in the launchers. */
export const LOCK_FILE = "deno.lock";

/** The POSIX launcher `zuke setup` writes beside {@link CONFIG_FILE}. */
export const LAUNCHER_FILE = "zuke";

/**
 * Set to `1` by the launchers `zuke setup` writes, in the environment of what
 * they start; this command does not read it.
 */
export const FORWARDED_ENV = "ZUKE_FORWARDED";

/**
 * Set to a project root by a script that starts `zuke` from inside it (a
 * hosted build's download launcher does), so this `zuke` does not refuse that
 * root at the trust gate: the caller named the project by running it there.
 */
export const LAUNCHER_ROOT_ENV = "ZUKE_LAUNCHER_ROOT";

/** Where a forwarded command runs, and how. */
export interface BuildLocation {
  /** The absolute repository root: the directory holding `zuke.json`. */
  root: string;
  /** Whether a `deno.lock` sits at the root, so the run passes `--frozen`. */
  frozen: boolean;
  /**
   * The build file's name: the one the root's `zuke.json` names in its
   * `build` field, `zuke.ts` when it names none.
   */
  build: string;
  /**
   * The runtime the build file runs on: the `runtime` field of the root's
   * `zuke.json`, `deno` when it names none.
   */
  runtime: ProjectRuntime;
  /**
   * The `@zuke/engine` release that runs the build when the root has no
   * build file: the `engine` field of its `zuke.json`, which then describes a
   * build another SDK hosts. `null` when the root has its own build file.
   */
  engine: string | null;
}

/** What the trust gate needs to know about a filesystem entry. */
export interface Ownership {
  /** The numeric owner, or `null` where the platform reports none (Windows). */
  uid: number | null;
  /** The permission bits, or `null` where the platform reports none. */
  mode: number | null;
}

/**
 * The filesystem questions discovery asks, injectable so the walk and its
 * trust gate are testable without a filesystem or a second user.
 */
export interface BuildProbe {
  /** Whether a path exists (the link itself, not its target). */
  exists(path: string): Promise<boolean>;
  /**
   * The owner and mode of what a path resolves to, or `null` when nothing is
   * there.
   */
  ownership(path: string): Promise<Ownership | null>;
  /** The path with every link resolved. */
  realPath(path: string): Promise<string>;
  /**
   * The target a symlink names, exactly as written in the link (possibly
   * relative to the link's directory), or `null` when `path` is not a link.
   */
  readLink(path: string): Promise<string | null>;
  /** The current user's numeric id, or `null` where the platform has none. */
  uid(): number | null;
  /** The text of a file. */
  readText(path: string): Promise<string>;
}

/**
 * `FileTasks.stat` a path, or `null` when nothing is there. Follows links, since
 * the gate judges the directory the build actually runs in. A `NotFound` maps
 * to `null`; any other error is rethrown rather than masked as absence.
 */
async function statOrNull(path: string): Promise<PathInfo | null> {
  try {
    return await FileTasks.stat(path);
  } catch (error) {
    if (FileTasks.isNotFound(error)) return null;
    throw error;
  }
}

/** The real, `Deno`-backed {@link BuildProbe}. */
export const defaultBuildProbe: BuildProbe = {
  exists: (path) => FileTasks.exists(path),
  async ownership(path: string): Promise<Ownership | null> {
    const info = await statOrNull(path);
    return info === null ? null : { uid: info.uid, mode: info.mode };
  },
  realPath(path: string): Promise<string> {
    return FileTasks.realPath(path);
  },
  async readLink(path: string): Promise<string | null> {
    const info = await FileTasks.lstat(path);
    return info.isSymlink ? await FileTasks.readLink(path) : null;
  },
  uid(): number | null {
    return RuntimeTasks.userId();
  },
  readText(path: string): Promise<string> {
    return FileTasks.readText(path);
  },
};

/**
 * Thrown when the build discovery found cannot be trusted — see the module
 * docs for why it is refused rather than run.
 */
export class UntrustedBuildError extends Error {
  /** The error's name, as reported by `String(error)` and stack traces. */
  override name = "UntrustedBuildError";

  /** The directory holding the `zuke.json` that was found. */
  readonly root: string;
  /** What the gate refused, as a clause: "the directory … ". */
  readonly reason: string;

  /**
   * Build the refusal for `root`, explaining `reason` and the ways forward.
   *
   * @param root The directory holding the `zuke.json` that was found.
   * @param reason What the gate refused, as a clause: "the directory … ".
   */
  constructor(root: string, reason: string) {
    // Prose only — never a rendered shell line to paste, since `root` is
    // whatever the filesystem says.
    super(
      `zuke: refusing to run the build at ${root}: ${reason}, so the files ` +
        `there could have been planted by someone else. If you trust it, ` +
        `make them yours (or stop them being writable by everyone) and run ` +
        `zuke again.`,
    );
    this.root = root;
    this.reason = reason;
  }
}

/**
 * The files Deno and npm discover in a root's ancestors, gated like the root's
 * own: an import map in one rewrites what `zuke.ts` imports, and a workspace's
 * lockfile and npm config decide what its member installs, and from where.
 */
const ANCESTOR_CONFIG_FILES = [
  ...DENO_CONFIG_FILES,
  "package.json",
  NPM_LOCK_FILE,
  ".npmrc",
];

/**
 * The files in the root itself that decide what runs: the marker, the default
 * build file, Deno's lockfile, and what is gated in an ancestor too. A build
 * file the marker names is judged on top of these. Owning the directory is not
 * owning these — a `chown` of the directory alone leaves them as they were. The
 * probe follows links, so a symlinked file is judged by the file it points at.
 */
const ROOT_FILES = [
  CONFIG_FILE,
  BUILD_FILE,
  LOCK_FILE,
  ...ANCESTOR_CONFIG_FILES,
];

/** The world-writable permission bit. */
const WORLD_WRITABLE = 0o002;

/**
 * Refuse an entry owned by someone other than `uid`, or writable by everyone;
 * an absent entry, or a property the platform does not report, passes.
 * `subject` names the entry in the refusal.
 */
function assertEntry(
  own: Ownership | null,
  subject: string,
  uid: number,
  root: AbsolutePath,
): void {
  if (own === null) return;
  if (own.uid !== null && own.uid !== uid) {
    throw new UntrustedBuildError(
      root.path,
      `${subject} is owned by user ${own.uid}, not you (${uid})`,
    );
  }
  if (own.mode !== null && (own.mode & WORLD_WRITABLE) !== 0) {
    throw new UntrustedBuildError(
      root.path,
      `${subject} is writable by everyone`,
    );
  }
}

/**
 * Walk up from `cwd` to the nearest directory holding {@link CONFIG_FILE},
 * asking `probe`. Returns `null` when no ancestor has one — the caller is not
 * inside a Zuke project. A root equal to `vouched`, the directory the script
 * that started this process named ({@link LAUNCHER_ROOT_ENV}), is not held to
 * the trust gate.
 *
 * @throws {UntrustedBuildError} when the root found fails the trust gate (see
 *   the module docs).
 */
export async function locateBuild(
  cwd: string,
  probe: BuildProbe,
  vouched: string | undefined = EnvTasks.get(LAUNCHER_ROOT_ENV),
): Promise<BuildLocation | null> {
  let dir = absolutePath(cwd);
  while (true) {
    if (await probe.exists(dir(CONFIG_FILE).path)) {
      // The root a script started this from was named by running it there.
      const named = vouched !== undefined && dir.path === vouched;
      if (!named) await assertTrusted(dir, probe);
      // Read only once the marker passed the gate, and then hold the file it
      // names to the same gate: it is the one that runs.
      const config = await probe.readText(dir(CONFIG_FILE).path);
      const build = buildFileNamed(config);
      const runtime = runtimeNamed(config);
      const uid = probe.uid();
      if (!named && uid !== null && build !== BUILD_FILE) {
        await assertFilesOwned(dir, [build], uid, probe, dir);
      }
      return {
        root: dir.path,
        build,
        runtime,
        frozen: await probe.exists(dir(LOCK_FILE).path),
        engine: await probe.exists(dir(build).path)
          ? null
          : await hostedEngine(dir, build, probe),
      };
    }
    if (dir.isRoot) return null;
    dir = dir.parent();
  }
}

/**
 * The trust gate. Inert when the platform reports no user id; otherwise the
 * root must be owned by the current user and not world-writable, the files in
 * it that decide what runs must be the user's too, and no ancestor may hold a
 * Deno- or npm-discovered config file owned by someone else. An entry the
 * platform reports without an owner or mode is not judged on that property.
 */
async function assertTrusted(
  root: AbsolutePath,
  probe: BuildProbe,
): Promise<void> {
  const uid = probe.uid();
  if (uid === null) return;
  assertEntry(await probe.ownership(root.path), "the directory", uid, root);
  await assertFilesOwned(root, ROOT_FILES, uid, probe, root);
  for (let dir = root; !dir.isRoot;) {
    dir = dir.parent();
    await assertFilesOwned(dir, ANCESTOR_CONFIG_FILES, uid, probe, root);
  }
}

/**
 * Refuse when any of `names` in `dir` exists and is owned by someone other
 * than `uid` or writable by everyone — see {@link assertEntry}.
 */
async function assertFilesOwned(
  dir: AbsolutePath,
  names: string[],
  uid: number,
  probe: BuildProbe,
  root: AbsolutePath,
): Promise<void> {
  for (const name of names) {
    const file = dir(name).path;
    assertEntry(await probe.ownership(file), file, uid, root);
  }
}

/** The field of `zuke.json` naming the `@zuke/engine` release that runs a build with no `zuke.ts`. */
export const ENGINE_FIELD = "engine";

/** One exact release, since a range would float the engine between runs. */
const ENGINE_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;

/**
 * The `engine` a root with no build file pins: such a root holds a build
 * another SDK hosts, and nothing could run it without one — in particular
 * not Deno, which a hosted build never needs.
 * @throws when `zuke.json` names none, or names one that is not exact.
 */
async function hostedEngine(
  root: AbsolutePath,
  build: string,
  probe: BuildProbe,
): Promise<string> {
  const engine = await engineVersion(root, probe);
  if (engine === null) {
    throw new Error(
      `zuke: ${root.path} has no ${build}, and its ${CONFIG_FILE} ` +
        `names no '${ENGINE_FIELD}' release to run its 'sdk' build with`,
    );
  }
  return engine;
}

/** The refusal of an `engine` value that is not an exact version. */
function badEngineNotice(value: string): string {
  return `zuke: zuke.json names '${ENGINE_FIELD}': '${value}', which is not ` +
    `an exact version like 1.2.3`;
}

/**
 * The `engine` field of the root's `zuke.json`: the `@zuke/engine` release
 * that runs a build with no `zuke.ts`, or `null` when the file names none.
 *
 * @throws when the file is not JSON or the version is not exact, saying which.
 */
async function engineVersion(
  root: AbsolutePath,
  probe: BuildProbe,
): Promise<string | null> {
  const path = root(CONFIG_FILE).path;
  let config: unknown;
  try {
    config = JSON.parse(await probe.readText(path));
  } catch (error) {
    throw new Error(
      `zuke: ${path} is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  const engine = typeof config === "object" && config !== null &&
      ENGINE_FIELD in config
    ? config[ENGINE_FIELD]
    : undefined;
  if (typeof engine !== "string" || engine === "") return null;
  if (!ENGINE_VERSION.test(engine)) throw new Error(badEngineNotice(engine));
  return engine;
}

/**
 * The build `location` runs, as the CLI names it to a person: the root's
 * `zuke.ts`, or for a build another SDK hosts its `zuke.json` and the engine
 * that runs it: the binary's own `engine` when it serves the pin, else the
 * release the file pins.
 */
export function buildLabel(
  location: BuildLocation,
  engine?: EmbeddedEngine,
): string {
  if (location.engine === null) return `${location.root}/${location.build}`;
  const serving = servingEngine(location, engine);
  return `${location.root}/${CONFIG_FILE}, on ${
    serving === undefined
      ? `@zuke/engine ${location.engine}`
      : `the built-in @zuke/engine ${serving.version}`
  }`;
}

/** The module that runs a build another SDK hosts: `@zuke/engine` at `version`. */
export function engineSpecifier(version: string): string {
  return `jsr:@zuke/engine@${version}`;
}

/** What a forwarded command runs: the build file, or the engine release for a root without one. */
function buildModule(location: BuildLocation): string {
  return location.engine === null
    ? location.build
    : engineSpecifier(location.engine);
}

/**
 * The `deno` argv for a forwarded command — the launchers' invocation, with
 * `--frozen` only when the location has a lockfile to verify against. Pure.
 */
export function buildRunArgs(
  location: BuildLocation,
  args: string[],
): string[] {
  // Deno finds a lock only beside a Deno config, which a hosted build has no
  // reason to keep, so the engine route names it; the build file's lock sits
  // beside its config as always.
  const lock = location.engine === null ? [] : [`--lock=${LOCK_FILE}`];
  return [
    "run",
    "-A",
    ...(location.frozen ? [...lock, "--frozen"] : []),
    buildModule(location),
    ...args,
  ];
}

/**
 * The binary's `engine`, when it is the one to run `location`: a hosted build
 * whose pinned release it serves. `undefined` for a `zuke.ts` build, for a
 * run without an embedded engine, and for a pin it cannot serve.
 */
export function servingEngine(
  location: BuildLocation,
  engine: EmbeddedEngine | undefined,
): EmbeddedEngine | undefined {
  return location.engine !== null && engine?.serves(location.engine)
    ? engine
    : undefined;
}

/**
 * Run a forwarded command through `runner`. A hosted build whose pin the
 * binary's own `engine` serves runs on it: the binary again, in engine mode,
 * with `args` as they are. A build file on Node runs as `node <build>`, and
 * anything else on Deno with {@link buildRunArgs} — except a hosted build in
 * the binary or on Node, which never falls back to Deno: a project another SDK
 * hosts needs nothing from Deno's stack. `runtime` is the one this CLI runs
 * on.
 * @throws {Error} for a hosted build the binary cannot serve, or a CLI on
 * Node cannot run, naming how to get a zuke that does.
 */
export function runBuild(
  runner: BuildRunner,
  location: BuildLocation,
  args: string[],
  env?: Readonly<Record<string, string>>,
  engine?: EmbeddedEngine,
  runtime: RuntimeFacts["name"] = RuntimeTasks.facts().name,
): Promise<number> {
  const serving = servingEngine(location, engine);
  if (serving !== undefined) {
    return runner(location.root, args, serving.program, {
      ...env,
      [EMBEDDED_ENGINE_ENV]: "1",
    });
  }
  if (location.engine !== null && runtime !== "deno") {
    // Installed from npm and run by Node: the Deno route would make a project
    // another SDK hosts need Deno, which it never does.
    throw new Error(
      `zuke: this zuke runs on Node and has no @zuke/engine to run ` +
        `${CONFIG_FILE}'s ${location.engine}. Install the zuke binary ` +
        `(${BINARY_INSTALL_DOCS}).`,
    );
  }
  if (engine !== undefined && location.engine !== null) {
    throw new Error(
      `zuke: this zuke's built-in @zuke/engine ${engine.version} cannot run ` +
        `${CONFIG_FILE}'s ${location.engine}. Install a zuke release that ` +
        `carries it (${BINARY_INSTALL_DOCS}; brew upgrade zuke for ` +
        "Homebrew), or move the project with `zuke upgrade --engine`.",
    );
  }
  // A build file on Node runs as `node <build>`: Node strips the types of a
  // TypeScript file itself, and resolves its imports from node_modules.
  if (location.engine === null && location.runtime === "node") {
    return runner(
      location.root,
      [location.build, ...args],
      NODE,
      env,
      { dependencies: asksAboutBuild(args) ? "as they are" : "current" },
    );
  }
  return runner(location.root, buildRunArgs(location, args), undefined, env);
}

/** The program a build file on Node runs with: the one {@link resolveNode} finds. */
export const NODE = "node";

/** The launchers' notice for a build on Deno, verbatim. */
export const DENO_SUPPORT_NOTICE: string = denoSupportNotice("—");

/**
 * Whether `zuke` prints {@link DENO_SUPPORT_NOTICE} before running the build
 * at `location`: a build file on Deno. A build on Node, or one another SDK
 * hosts, is told nothing.
 */
export function owesDenoSupportNotice(location: BuildLocation): boolean {
  return location.engine === null && location.runtime === "deno";
}

/** The launchers' notice for a run without a lockfile, verbatim. */
export const NO_LOCK_NOTICE: string = noLockNotice("—");

/**
 * The stderr line naming the build a forwarded command runs, printed when
 * that build is not in the working directory — so a run that discovery chose
 * is never silent about what it chose.
 */
export function runningNotice(
  location: BuildLocation,
  engine?: EmbeddedEngine,
): string {
  if (location.engine === null) {
    return `zuke: running ${location.root}/${location.build}`;
  }
  const serving = servingEngine(location, engine);
  return `zuke: running ${location.root}/${CONFIG_FILE} with ${
    serving === undefined
      ? buildModule(location)
      : `the built-in @zuke/engine ${serving.version}`
  }`;
}

/** How a {@link BuildRunner} runs a build. */
export interface BuildRunOptions {
  /**
   * What a build on Node needs of its dependencies: `current`, the default,
   * installs them first when they are missing or out of date; `as they are`
   * runs it with what is there, for a command that only asks about the build,
   * and waits for no other install.
   */
  dependencies?: "current" | "as they are";
}

/**
 * Runs `program <args>` from `root` — Deno when `program` is omitted,
 * {@link NODE} for a build file on Node, else the program at that path (this
 * binary, to run its built-in engine) — and resolves to its exit code: the
 * injectable subprocess seam, so the forwarding is testable without a build.
 * `env` adds variables to the environment the child inherits, and `options`
 * says how the build is run.
 */
export type BuildRunner = (
  root: string,
  args: string[],
  program?: string,
  env?: Readonly<Record<string, string>>,
  options?: BuildRunOptions,
) => Promise<number>;

/**
 * Whether the command `args` only asks what the build is: what `zuke --help`
 * and `zuke --version` run for the build's half of their answer.
 */
function asksAboutBuild(args: string[]): boolean {
  return args.length === 1 && (args[0] === "--help" || args[0] === "--version");
}

/** Why a build may not have answered `--help` or `--version`. */
const STALE_DEPENDENCIES_NOTICE =
  "zuke: this build's dependencies are missing or out of date; running a " +
  "target, or `zuke --list`, installs them.";

/** The exit code of a running build, with the signals held until it exits. */
function supervise(build: ChildProcess): Promise<number> {
  return holdingSignals((watch) => watch(build));
}

/**
 * A {@link BuildRunner} that installs a missing Node or Deno through `setup`
 * (see `runtime_install.ts`). Deno is found by {@link spawnDeno}, which puts
 * it first on the child's `PATH`; {@link NODE} by {@link resolveNode}, and it
 * goes first there too. A build on Node then has its dependencies installed
 * when they are missing or out of date (see `node_modules.ts`), and is not run
 * when that fails: the exit code is npm's. Stdio is inherited, because
 * `zuke mcp` speaks JSON-RPC over the same stdin/stdout and a build may
 * prompt. For the build's lifetime the parent handles signals as
 * {@link holdingSignals} says, so an interrupted build is never orphaned with
 * its exit code lost.
 */
export function buildRunnerWith(setup: RuntimeSetup): BuildRunner {
  return async (root, args, program, env, run = {}): Promise<number> => {
    const options: DenoSpawnOptions = {
      cwd: root,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      env: { ...env },
    };
    if (program === NODE) {
      const node = await resolveNode(root, provisionNode(setup));
      const notice = (line: string) => setup.notice(line);
      const current = run.dependencies !== "as they are";
      if (current) {
        const code = await installDependencies(root, { node, notice });
        if (code !== 0) return code;
      }
      const code = await supervise(
        await spawnFirst(
          args,
          options,
          [node],
          (tried) => new NodeNotFoundError(tried),
        ),
      );
      if (!current && code !== 0 && await neededInstall(root) !== null) {
        notice(STALE_DEPENDENCIES_NOTICE);
      }
      return code;
    }
    const child = program === undefined
      ? await spawnDeno(args, options, denoCandidates(), provisionDeno(setup))
      : ProcessTasks.spawn(program, (s) => {
        s.args(...args).cwd(root).stdin("inherit").stdout("inherit")
          .stderr("inherit");
        for (
          const [name, value] of Object.entries({ ...env, ...QUIET_DENO_ENV })
        ) {
          s.env(name, value);
        }
        return s;
      });
    return await supervise(child);
  };
}

/** The default {@link BuildRunner}: {@link buildRunnerWith} the real terminal and installers. */
export const defaultBuildRunner: BuildRunner = buildRunnerWith(
  defaultRuntimeSetup,
);
