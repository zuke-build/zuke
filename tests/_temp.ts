// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Throwaway temp-directory scopes for the test suite. Every layer — unit,
 * integration and e2e — needs "a fresh directory, cleaned up afterwards", and
 * hand-rolling the `try`/`finally` in each test both repeats the cleanup and
 * repeats the mistake of letting a removal error mask the assertion failure the
 * test actually cares about.
 *
 * @module
 */

import { FileTasks, RuntimeTasks } from "@zuke/core";

/** Where a scope's directory goes, and the start of its name. */
export interface TempOptions {
  /** The parent directory, the system temp directory when unset. */
  dir?: string;
  /** The start of the directory's name. */
  prefix?: string;
}

/**
 * A fresh directory inside `options.dir`, or the system temp directory, made
 * through core's file tasks like the code under test.
 */
export function makeTempDir(options?: TempOptions): Promise<string> {
  const { dir, prefix = "tmp-" } = options ?? {};
  return FileTasks.makeTempDirectory((s) =>
    dir === undefined ? s.prefix(prefix) : s.prefix(prefix).dir(dir)
  );
}

/**
 * Remove `dir` best-effort. A removal error (e.g. a Windows file lock, or a
 * body that already deleted the directory) must never replace the test's own
 * failure, which is the error worth seeing.
 */
async function discard(dir: string): Promise<void> {
  try {
    await FileTasks.remove(dir, { recursive: true });
  } catch {
    // ignore — the temp dir is throwaway; masking the real error is worse.
  }
}

/**
 * Run `fn` against a fresh temp directory, removed afterwards even on failure.
 * `options` places the directory and names its `prefix`.
 */
export async function withTemp(
  fn: (dir: string) => void | Promise<void>,
  options?: TempOptions,
): Promise<void> {
  const dir = await makeTempDir(options);
  try {
    await fn(dir);
  } finally {
    await discard(dir);
  }
}

/**
 * {@link withTemp}, with the process `cwd` switched into the temp directory for
 * the duration — for code under test that resolves paths relative to the
 * working directory. The original `cwd` is restored before the directory is
 * removed, so the removal cannot fail on "in use".
 */
export async function withTempCwd(
  fn: (dir: string) => void | Promise<void>,
  options?: TempOptions,
): Promise<void> {
  const dir = await makeTempDir(options);
  const cwd = RuntimeTasks.cwd();
  try {
    RuntimeTasks.chdir(dir);
    await fn(dir);
  } finally {
    RuntimeTasks.chdir(cwd);
    await discard(dir);
  }
}

/** The names of `dir`'s entries, sorted: what a test asserts is left behind. */
export async function entryNames(dir: string): Promise<string[]> {
  return (await FileTasks.readDirectory(dir)).map((e) => e.name).sort();
}
