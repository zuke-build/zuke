// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * A minimal, dependency-free JSON-RPC 2.0 layer for the MCP server.
 *
 * MCP's stdio transport is newline-delimited JSON-RPC 2.0: each message is a
 * single JSON object on its own line, read from stdin and written to stdout
 * (diagnostics go to stderr so they never corrupt the protocol stream). This
 * module provides the wire types, the standard error codes, and a {@link
 * serveStdio} read loop; the method dispatch lives in {@link McpServer}.
 *
 * @module
 */

import { type AwaitedWriter, stdinBytes, stdoutWriter } from "../stdio.ts";

/** A JSON-RPC 2.0 request or notification (a notification omits `id`). */
export interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  /** Present for a request (correlates the response); absent for a notification. */
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: unknown;
}

/** A JSON-RPC 2.0 error object. */
export interface JsonRpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

/** A JSON-RPC 2.0 response — exactly one of `result` or `error` is set. */
export interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: JsonRpcError;
}

/** Standard JSON-RPC 2.0 error codes. */
export const PARSE_ERROR = -32700;
/** The JSON sent is not a valid Request object. */
export const INVALID_REQUEST = -32600;
/** The method does not exist or is not available. */
export const METHOD_NOT_FOUND = -32601;
/** Invalid method parameters. */
export const INVALID_PARAMS = -32602;
/** Internal JSON-RPC error. */
export const INTERNAL_ERROR = -32603;

/** Build a success response for request `id`. */
export function ok(
  id: string | number | null,
  result: unknown,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

/** Build an error response for request `id`. */
export function err(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

/**
 * The per-request context a transport hands the message handler, and the only
 * thing an authenticator sees of the request. Empty on the stdio transport,
 * which has no request to describe.
 */
export interface McpRequestContext {
  /** The request headers; an empty {@link Headers} on stdio. */
  readonly headers: Headers;
  /**
   * The HTTP request the caller arrived on, when it did — so an authenticator
   * can read its method and URL, not just its headers. Absent on the stdio
   * transport, which has no request.
   *
   * Its **body is deliberately empty**: the body belongs to the transport, which
   * reads it once to parse the JSON-RPC message, and a credential never lives
   * there. Everything else — method, URL, headers — is the real request's.
   */
  readonly request?: Request;
  /**
   * Aborts when the caller is gone: the stdio input ended, the HTTP server is
   * shutting down, or the HTTP client went away where the runtime reports it.
   * A long call, such as `wait_run`, stops waiting when it aborts.
   */
  readonly signal?: AbortSignal;
}

/**
 * A request context with no headers — what the stdio transport hands the
 * handler, and the default for a direct {@link McpRequestContext}-less call.
 */
export const EMPTY_CONTEXT: McpRequestContext = { headers: new Headers() };

/**
 * The JSON-RPC id of a parsed message, or `null` when it carries none — so an
 * error response raised before dispatch can still be correlated by the client.
 */
export function messageId(message: unknown): string | number | null {
  if (
    typeof message === "object" && message !== null && "id" in message &&
    (typeof message.id === "string" || typeof message.id === "number")
  ) {
    return message.id;
  }
  return null;
}

/**
 * Read newline-delimited JSON-RPC messages from `input`, pass each parsed
 * message to `handle`, and write any non-null response back to `output`
 * (newline-framed). A line that is not valid JSON yields a parse-error response
 * with a null id, per JSON-RPC. Messages are handled one at a time, in order,
 * except those `unqueued` picks: each of those is handled beside the rest, its
 * response sent when it is ready. Returns when the input stream ends and every
 * message has been answered.
 */
export async function serveStdio(
  handle: (
    message: unknown,
    ctx: McpRequestContext,
  ) => Promise<JsonRpcResponse | null>,
  input: ReadableStream<Uint8Array> = stdinBytes(),
  output: AwaitedWriter = stdoutWriter(),
  unqueued: (message: unknown) => boolean = () => false,
): Promise<void> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const send = (response: JsonRpcResponse): Promise<number> =>
    output.write(encoder.encode(`${JSON.stringify(response)}\n`));

  // Aborted when the input ends, so a wait still open stops rather than
  // keeping the process alive for its client that is gone.
  const ended = new AbortController();
  const ctx: McpRequestContext = {
    headers: new Headers(),
    signal: ended.signal,
  };
  const handleLine = async (raw: string): Promise<void> => {
    const line = raw.trim();
    if (line === "") return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      await send(err(null, PARSE_ERROR, "Parse error"));
      return;
    }
    // Backstop, mirroring the one inside the server's tools/call: a dispatch
    // that throws must not end the read loop, or one bad message silently
    // kills the connection for every message after it.
    let response: JsonRpcResponse | null;
    try {
      response = await handle(message, ctx);
    } catch {
      await send(err(messageId(message), INTERNAL_ERROR, "Internal error"));
      return;
    }
    if (response !== null) await send(response);
  };

  // The unqueued messages still being handled; the input ending waits for them.
  const aside = new Set<Promise<void>>();
  // The first failure of one of them (a response that could not be written),
  // which ends the loop as an awaited message's failure would.
  let failed: { error: unknown } | undefined;
  const rethrow = (): void => {
    if (failed !== undefined) throw failed.error;
  };
  const take = async (raw: string): Promise<void> => {
    rethrow();
    if (!isUnqueued(raw, unqueued)) return await handleLine(raw);
    const handled = handleLine(raw);
    aside.add(handled);
    handled.then(
      () => aside.delete(handled),
      (error: unknown) => {
        aside.delete(handled);
        failed ??= { error };
      },
    );
  };

  let buffer = "";
  for await (const chunk of input) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      await take(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
  }
  // Flush any pending multi-byte character and process a final line that the
  // stream ended without terminating, so no message is silently dropped.
  buffer += decoder.decode();
  await take(buffer);
  ended.abort();
  await Promise.all(aside);
  rethrow();
}

/**
 * Whether a raw line is a message `unqueued` picks; an unparseable one is
 * not.
 */
function isUnqueued(
  raw: string,
  unqueued: (message: unknown) => boolean,
): boolean {
  try {
    return unqueued(JSON.parse(raw));
  } catch {
    return false;
  }
}
