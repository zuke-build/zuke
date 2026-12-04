// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Recognise the one shell redirect `zuke import` can translate faithfully: a
 * command whose standard output goes to a file, `cmd args > file` (or `>>` to
 * append). The generated target runs the command, captures its stdout and
 * writes it with `FileTasks`, which is what the shell does. Every other
 * redirect (input `<`, a file descriptor such as `2>` or `>&2`, `>|`, more
 * than one) still needs a shell, so it stays a `// TODO` for a human.
 *
 * @module
 */

import { needsShell, tokenize, unquotedIndexes } from "./translate.ts";

/** A command whose stdout a shell redirect sends to a file. */
export interface StdoutRedirect {
  /** The command's argv (never empty). */
  readonly argv: readonly string[];
  /** The file the output goes to. */
  readonly path: string;
  /** Whether `>>` appends to the file rather than replacing it. */
  readonly append: boolean;
}

/** Characters a shell would expand in a redirect target. */
const EXPANDS = /[*?[\]{}~]/;

/**
 * The redirect in `segment`, or `undefined` when it is not exactly one
 * unquoted `>`/`>>` to a single plain file name, after a command that needs
 * no shell of its own.
 */
export function stdoutRedirect(segment: string): StdoutRedirect | undefined {
  const at = unquotedIndexes(segment, ">");
  if (at.length === 0) return undefined;
  const append = at.length === 2 && at[1] === at[0] + 1;
  if (at.length !== (append ? 2 : 1)) return undefined;
  const start = at[0];
  const end = at[at.length - 1] + 1;
  // `2>`, `&>`, `>&2` and `>|` aim a descriptor or force a clobber, not stdout.
  const before = segment[start - 1] ?? "";
  if (/[0-9&]/.test(before) || /[&|]/.test(segment[end] ?? "")) {
    return undefined;
  }
  const command = segment.slice(0, start).trim();
  const target = segment.slice(end).trim();
  if (command === "" || needsShell(command) || needsShell(target)) {
    return undefined;
  }
  const argv = tokenize(command);
  const file = tokenize(target);
  if (argv === undefined) return undefined;
  if (file === undefined || file.length !== 1 || EXPANDS.test(target)) {
    return undefined;
  }
  return { argv, path: file[0], append };
}
