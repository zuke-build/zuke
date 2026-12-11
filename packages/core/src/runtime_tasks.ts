// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * `RuntimeTasks`: what a package asks about the process it runs in — which
 * runtime, which operating system and architecture, where the executable is,
 * which module started it and with what arguments, where it works and whether
 * a stream is a terminal — answered the same on every runtime, and how it
 * exits.
 *
 * @module
 */

import process from "node:process";
import { userId } from "./fs.ts";
import { archName, type HostOs, hostOs } from "./host.ts";
import type { PathLike } from "./path.ts";
import { promptLine } from "./stdio.ts";
import {
  mainModule,
  programArgs,
  type RuntimeFacts,
  runtimeFacts,
} from "./runtime.ts";

export type { RuntimeFacts } from "./runtime.ts";

/** A standard stream of the process, for {@link RuntimeTasksApi.isTerminal}. */
export type StandardStream = "stdin" | "stdout" | "stderr";

/** The shape of {@link RuntimeTasks}. */
export interface RuntimeTasksApi {
  /** Which runtime this is, its version, and whether it is a compiled binary. */
  facts(): RuntimeFacts;

  /** The operating system, by the names Deno uses: `windows`, `darwin`, … */
  os(): HostOs;

  /** The path of the executable running this process. */
  execPath(): string;

  /** The URL of the module the process was started on. */
  mainModule(): string;

  /** The arguments the process was started with, after the module. */
  args(): string[];

  /** The id of the user this process runs as, or `null` on Windows. */
  userId(): number | null;

  /**
   * The CPU architecture: `x86_64` or `aarch64`, by the names Deno uses, on
   * every runtime. Any other CPU is named as the runtime's `process.arch`
   * reports it.
   */
  arch(): string;

  /** The process's current working directory. */
  cwd(): string;

  /** Make `path` the process's working directory. */
  chdir(path: PathLike): void;

  /** Whether `stream` is connected to a terminal. */
  isTerminal(stream: StandardStream): boolean;

  /**
   * Ask `question` with a ` [y/N]` hint and return whether the answer was `y`
   * or `yes` (any case). Anything else, and the end of input, is `false`. When
   * stdin is not a terminal nothing is asked and the answer is `false`, on
   * every runtime, so piped input is never taken as consent. The question is
   * shown as given.
   */
  confirm(question: string): boolean;

  /**
   * Show `message` and return the line typed in answer, without its line
   * break; `null` when stdin ends first. When stdin is not a terminal nothing
   * is shown or read and the answer is `null`, on every runtime, so a piped or
   * closed stdin never blocks and is never taken as an answer. Works on Node,
   * which has no global `prompt`, as well as Deno. The message is shown as
   * given.
   */
  prompt(message: string): string | null;

  /**
   * End the process with exit `code`.
   *
   * @throws {RangeError} when `code` is not an integer.
   */
  exit(code: number): never;
}

/** Whether a typed `answer` (or `null` at the end of input) is a yes. */
export function isYes(answer: string | null): boolean {
  const word = answer?.trim().toLowerCase();
  return word === "y" || word === "yes";
}

/**
 * Ask `question` through `ask` (a seam for the terminal) and parse the answer;
 * `false` without asking when `terminal` is false.
 */
export function confirmWith(
  terminal: boolean,
  ask: (message: string) => string | null,
  question: string,
): boolean {
  return isYes(promptWith(terminal, ask, `${question} [y/N]`));
}

/**
 * Ask `message` through `ask` (a seam for the terminal); `null` without asking
 * when `terminal` is false.
 */
export function promptWith(
  terminal: boolean,
  ask: (message: string) => string | null,
  message: string,
): string | null {
  return terminal ? ask(message) : null;
}

/** Facts about the running process, on whichever runtime it is. */
export const RuntimeTasks: RuntimeTasksApi = {
  facts(): RuntimeFacts {
    return runtimeFacts();
  },

  os(): HostOs {
    return hostOs();
  },

  execPath(): string {
    return process.execPath;
  },

  mainModule(): string {
    return mainModule();
  },

  args(): string[] {
    return programArgs();
  },

  userId(): number | null {
    return userId();
  },

  arch(): string {
    return archName();
  },

  cwd(): string {
    return process.cwd();
  },

  chdir(path: PathLike): void {
    process.chdir(String(path));
  },

  isTerminal(stream: StandardStream): boolean {
    return process[stream].isTTY === true;
  },

  confirm(question: string): boolean {
    return confirmWith(
      RuntimeTasks.isTerminal("stdin"),
      promptLine,
      question,
    );
  },

  prompt(message: string): string | null {
    return promptWith(RuntimeTasks.isTerminal("stdin"), promptLine, message);
  },

  exit(code: number): never {
    return process.exit(code);
  },
};
