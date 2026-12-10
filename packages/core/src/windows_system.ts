// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Naming Windows' own programs safely: by their full path under the system
 * directory, never by name, which Node's search tries in the working
 * directory first. Running a batch file needs `cmd.exe`, and ending a process
 * tree needs `taskkill.exe`, so both come from here. Internal (not a
 * published entrypoint).
 *
 * @module
 */

/** The value of the variable `name` in `env`, whatever the case of its name. */
export function variable(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  return Object.entries(env).find(([known]) => known.toUpperCase() === name)
    ?.[1];
}

/**
 * A Windows system program, such as `cmd.exe` or `taskkill.exe`, by its full
 * path, from the system directory `env` names. Never by name: Node's search
 * for a name tries the working directory first, where anything may lie.
 *
 * @param env The environment that names the system directory.
 * @param program The program's file name, under `System32`.
 * @param purpose What it is run for, to say what is refused.
 * @throws {Error} when `env` names no system directory, or one that is not a
 * full path on a drive: the program is never found by name, or relative to
 * anything.
 */
export function systemProgram(
  env: Readonly<Record<string, string | undefined>>,
  program: string,
  purpose: string,
): string {
  const root = variable(env, "SYSTEMROOT");
  if (root === undefined || !/^[A-Za-z]:\\[^"%]*$/.test(root)) {
    throw new Error(
      `Refusing to ${purpose}: the SystemRoot variable does not name ` +
        `a directory by its full path, so ${program} cannot be named by its own.`,
    );
  }
  return `${root.replace(/\\+$/, "")}\\System32\\${program}`;
}
