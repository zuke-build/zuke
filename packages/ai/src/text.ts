// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Text helpers for messages built from another program's output.
 *
 * @module
 */

/**
 * The first line of `text`, trimmed and capped at `max` characters (with an
 * ellipsis when cut) — what an error message or a report note quotes of a
 * failure, so a long or multi-line one cannot flood either.
 */
export function firstLine(text: string, max: number): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
