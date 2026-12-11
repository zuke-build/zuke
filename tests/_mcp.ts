// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Test helper: read an MCP `tools/call` reply. One reading of the JSON-RPC
 * envelope, so the tests that call tools agree on what a tool result is and
 * on how its error flag is read.
 */

/** The text block and error flag of one tool result. */
export interface ToolReply {
  /** The text of the result's first content block. */
  readonly text: string;
  /** Whether the tool reported an error (`isError: true`). */
  readonly isError: boolean;
}

/**
 * The tool result in a JSON-RPC `tools/call` reply. Throws, naming the reply,
 * when it is not one, so a test fails on the reply rather than on an empty
 * string.
 */
export function toolReply(reply: unknown): ToolReply {
  const result = field(reply, "result");
  const content = field(result, "content");
  const first: unknown = Array.isArray(content) ? content[0] : undefined;
  const text = field(first, "text");
  if (typeof text !== "string") {
    throw new Error(`not a tool result: ${JSON.stringify(reply)}`);
  }
  return { text, isError: field(result, "isError") === true };
}

/** `value[key]` when `value` is an object holding `key`, else `undefined`. */
export function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Reflect.get(value, key)
    : undefined;
}
