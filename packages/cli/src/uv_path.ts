// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Finding the uv a Python build's worker runs with.
 *
 * `zuke setup --sdk python` writes `"sdk": { "command": ["uv", "run",
 * "build.py"] }`, and uv then provides the Python interpreter and the `zuke`
 * SDK itself. So uv is the one tool such a build needs on the machine. The
 * engine asks {@link workerProgram} for the program before it starts the
 * worker: `uv` is the one on `PATH`, else the pinned uv `zuke` installs into
 * `ZUKE_UV_HOME` (`~/.zuke/uv`), else that uv installed on the spot
 * (`runtime_install.ts`). Any other program is left as `zuke.json` names it.
 *
 * @module
 */

import { FileTasks, ProcessTasks } from "@zuke/core";
import { defaultDenoHost, type DenoHost } from "./deno_path.ts";
import {
  defaultRuntimeSetup,
  provisionUv,
  type RuntimeSetup,
  uvBinary,
  uvHome,
} from "./runtime_install.ts";
import { UV_PIN } from "./uv_pin.ts";

/** Where to read about installing uv, named when none is found. */
export const UV_INSTALL_DOCS =
  "https://docs.astral.sh/uv/getting-started/installation/";

/** The program name a worker command starts with when uv runs it. */
const UV = "uv";

/** Thrown when a build's worker runs uv and none was found or installed. */
export class UvNotFoundError extends Error {
  /** The error's name, as reported by `String(error)` and stack traces. */
  override name = "UvNotFoundError";

  /** The executables that were looked for and not found, in the order tried. */
  readonly tried: readonly string[];

  /**
   * Build the failure from the candidates that were tried, in order.
   *
   * @param tried The executables that were looked for and not found.
   */
  constructor(tried: readonly string[]) {
    super(
      `zuke: this build's sdk.command runs uv, and none was found — tried ` +
        `${tried.join(", ")}. Install uv (${UV_INSTALL_DOCS}), or run zuke ` +
        `again and let it install uv ${UV_PIN.version}.`,
    );
    this.tried = tried;
  }
}

/**
 * Whether `program` starts from `PATH`: it is spawned with `--version`, which
 * leaves `PATHEXT` and the search itself to the OS, as the Node and Deno
 * lookups do.
 */
async function startsFromPath(program: string): Promise<boolean> {
  try {
    const child = ProcessTasks.spawn(
      program,
      (s) => s.args("--version").stdin("null").stdout("null").stderr("null"),
    );
    await child.status;
    return true;
  } catch (error) {
    if (FileTasks.isNotFound(error)) return false;
    throw error;
  }
}

/** What {@link workerProgram} asks of the machine, injectable for tests. */
export interface WorkerProgramHost {
  /** The environment questions: home directories, Windows. */
  readonly host: DenoHost;
  /** Whether a bare program name starts from `PATH`. */
  onPath(program: string): Promise<boolean>;
  /** Whether a file exists. */
  exists(path: string): Promise<boolean>;
  /** How a missing uv is installed. */
  readonly setup: RuntimeSetup;
}

/** The real {@link WorkerProgramHost}. */
export const defaultWorkerProgramHost: WorkerProgramHost = {
  host: defaultDenoHost,
  onPath: startsFromPath,
  exists: (path) => FileTasks.exists(path),
  setup: defaultRuntimeSetup,
};

/**
 * The executable to start a worker whose `sdk.command` begins with
 * `program`: for `uv`, the one on `PATH`, else the pinned uv `zuke`
 * installed, else that uv installed now (asking first on a terminal); any
 * other program unchanged. The `zuke` binary hands this to the engine as its
 * `resolveProgram`.
 *
 * @param program The first word of the build's `sdk.command`.
 * @throws {UvNotFoundError} when there is no uv and none may be installed.
 */
export function workerProgram(program: string): Promise<string> {
  return resolveWorkerProgram(program, defaultWorkerProgramHost);
}

/** {@link workerProgram} against `machine`, the seam tests drive. */
export async function resolveWorkerProgram(
  program: string,
  machine: WorkerProgramHost,
): Promise<string> {
  if (program !== UV) return program;
  if (await machine.onPath(UV)) return UV;
  const home = uvHome(machine.host);
  const tried = [UV];
  if (home !== undefined) {
    const pinned = uvBinary(home, machine.host);
    if (await machine.exists(pinned)) return pinned;
    tried.push(pinned);
  }
  return await provisionUv(machine.setup, machine.host)(
    new UvNotFoundError(tried),
  );
}
