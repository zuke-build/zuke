// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Text helpers for messages built from another program's output.
 *
 * @module
 */

/**
 * How much of a failure's text a message or a report note quotes: enough to
 * say what went wrong, short enough that a long one cannot flood either.
 */
export const SNIPPET_MAX = 300;

/** The message of a thrown value, whatever was thrown. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The first line of `text`, trimmed and capped at `max` characters (with an
 * ellipsis when cut) — what an error message or a report note quotes of a
 * failure, so a long or multi-line one cannot flood either.
 */
export function firstLine(text: string, max: number): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
