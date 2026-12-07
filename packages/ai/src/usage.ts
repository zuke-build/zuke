// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Token-usage helpers shared by every transport: the HTTP providers and the
 * `claude-code` CLI read their counts through the same two functions.
 *
 * @module
 */

import type { Usage } from "./types.ts";

/** A finite number, or `undefined` for anything else. */
export function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * Assemble a {@link Usage} from input/output/total counts, deriving the total
 * from input + output when the provider omits it. Returns `undefined` when no
 * count is present so callers can tell "not reported" from "zero".
 */
export function buildUsage(
  input: number | undefined,
  output: number | undefined,
  total: number | undefined,
): Usage | undefined {
  const resolvedTotal = total ??
    (input !== undefined && output !== undefined ? input + output : undefined);
  if (
    input === undefined && output === undefined && resolvedTotal === undefined
  ) {
    return undefined;
  }
  return {
    ...(input !== undefined ? { inputTokens: input } : {}),
    ...(output !== undefined ? { outputTokens: output } : {}),
    ...(resolvedTotal !== undefined ? { totalTokens: resolvedTotal } : {}),
  };
}
