// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * What installing a project's dependencies asks of the machine and
 * `@zuke/core` does not answer: when a file was last written, this process's
 * id, and whether another process is still running. One module, so the rest of
 * the package goes on reaching the runtime through core alone, and so it is
 * one file to remove once a published core answers these.
 *
 * `node:` modules serve this on both runtimes the CLI runs on.
 *
 * @module
 */

import { stat } from "node:fs/promises";
import process from "node:process";
import { FileTasks } from "@zuke/core";

/** The machine, injectable so a test needs no second process and no waiting. */
export interface System {
  /** When `path` was last written, in milliseconds; `null` when nothing is there. */
  modified(path: string): Promise<number | null>;
  /** The user owning `path`; `null` where the platform reports none. */
  owner(path: string): Promise<number | null>;
  /** This process's id. */
  pid(): number;
  /** Whether a process with this id is running, whoever owns it. */
  alive(pid: number): boolean;
  /** Resolve after `ms` milliseconds. */
  sleep(ms: number): Promise<void>;
}

/** Whether `error` is the operating system's `code`. */
function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** The real {@link System}. */
export const defaultSystem: System = {
  async modified(path: string): Promise<number | null> {
    try {
      return (await stat(path)).mtimeMs;
    } catch (error) {
      if (FileTasks.isNotFound(error) || hasCode(error, "ENOENT")) return null;
      throw error;
    }
  },
  owner: async (path) => (await FileTasks.stat(path)).uid,
  pid: () => process.pid,
  alive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      // Only "no such process" says it is gone: a process of another user's
      // refuses the question and is running all the same.
      return !hasCode(error, "ESRCH");
    }
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};
