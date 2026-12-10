// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Bounded capture of a child process's output.
 *
 * A command's stdout and stderr are captured into memory so
 * {@link "./shell.ts".CommandOutput} can hand them back, which means an
 * unbounded stream — a runaway test reporter, a container build log — would
 * otherwise grow a buffer until the run dies. Capture keeps a bounded **tail**
 * instead: the newest bytes up to the cap, which is the end anyone reads for the
 * failure. Live streaming to the terminal is unaffected; every byte still goes
 * to the sink as it arrives. Internal (not a published entrypoint).
 *
 * @module
 */

import type { ByteWriter } from "./ambient_output.ts";

/** The default capture cap per stream, in bytes (8 MiB). */
export const DEFAULT_MAX_CAPTURED_BYTES = 8 * 1024 * 1024;

/** The result of a bounded capture: the decoded text and whether bytes were lost. */
export interface Captured {
  /** The captured text — the tail of the stream when {@link Captured.truncated}. */
  readonly text: string;
  /** Whether the cap was reached and leading bytes were discarded. */
  readonly truncated: boolean;
}

/**
 * Render a byte count the way the truncation notice should read: `8 MiB`,
 * `4 KiB`, or a plain byte count when it is not a whole multiple.
 */
export function formatByteCap(bytes: number): string {
  const KiB = 1024;
  const MiB = KiB * KiB;
  if (bytes >= MiB && bytes % MiB === 0) return `${bytes / MiB} MiB`;
  if (bytes >= KiB && bytes % KiB === 0) return `${bytes / KiB} KiB`;
  return `${bytes} bytes`;
}

/**
 * The one-line notice prepended to truncated text, so a caller reading the
 * captured output sees that the beginning is missing rather than silently
 * parsing a fragment.
 */
export function truncationNotice(maxBytes: number): string {
  return `[output truncated to last ${formatByteCap(maxBytes)}]`;
}

/**
 * The text a caller reads from a capture: as it is, or, when the cap cut its
 * front, headed by {@link truncationNotice} and without the first line. The cut
 * is made at a byte, so that line is a fragment — of a word, a multi-byte
 * character, or a secret no redaction pattern would then match — and is
 * dropped whole. Used for the output an MCP run hands its client; a build's
 * own `CommandOutput.text()` keeps that line, as its caller already holds it.
 *
 * @param text The captured text.
 * @param truncated Whether the cap was reached and leading bytes were lost.
 * @param maxBytes The cap that applied, which the notice names.
 */
export function truncatedText(
  text: string,
  truncated: boolean,
  maxBytes: number,
): string {
  if (!truncated) return text;
  const newline = text.indexOf("\n");
  const rest = newline === -1 ? "" : text.slice(newline + 1);
  return rest === ""
    ? truncationNotice(maxBytes)
    : `${truncationNotice(maxBytes)}\n${rest}`;
}

/**
 * Reject a capture cap {@link captureStream} cannot honour — anything that is
 * not a positive whole number of bytes — at the setter, before a process is
 * spawned, rather than letting the trim loop fail mid-stream with an opaque
 * internal error.
 *
 * There is deliberately no "unlimited" sentinel: a caller that must keep every
 * byte passes a cap larger than the output it expects (`Number.MAX_SAFE_INTEGER`
 * for "however much there is"), so the ceiling is always visible in the code.
 *
 * @param bytes The requested cap.
 * @throws {RangeError} If `bytes` is not a positive integer.
 */
export function checkMaxCapturedBytes(bytes: number): void {
  if (Number.isInteger(bytes) && bytes > 0) return;
  throw new RangeError(
    `maxCapturedBytes must be a positive whole number of bytes, got ${bytes}. ` +
      `Pass the number of bytes to keep per stream, e.g. 8 * 1024 * 1024. ` +
      `There is no unlimited value: to keep everything, pass a cap larger ` +
      `than the output you expect, such as Number.MAX_SAFE_INTEGER.`,
  );
}

/**
 * Drain `stream`, writing every chunk to `sink` when one is given, and capture
 * at most `maxBytes` of it — dropping from the FRONT so the newest output
 * survives.
 *
 * The cut is made at a byte boundary, so a multi-byte character straddling it
 * decodes to a replacement character; that is the cost of bounding the buffer
 * without decoding incrementally.
 *
 * @param stream The child's stdout or stderr.
 * @param sink Where to tee each chunk live, or `null` to capture silently.
 * @param maxBytes The capture cap for this stream, in bytes.
 * @returns The captured tail and whether anything was dropped.
 */
export async function captureStream(
  stream: ReadableStream<Uint8Array>,
  sink: ByteWriter | null,
  maxBytes: number,
): Promise<Captured> {
  const reader = stream.getReader();
  const tail = new TailBuffer(maxBytes);
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (sink) sink.writeSync(value);
      tail.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return { text: tail.text(), truncated: tail.truncated };
}

/**
 * The newest bytes of a stream, up to a cap: what {@link captureStream} keeps,
 * for a caller that receives the bytes as writes rather than as a stream.
 *
 * The bytes live in one ring buffer that grows to the cap and then wraps, so a
 * push past the cap drops the oldest bytes in time proportional to the push,
 * and memory stays at the cap however the output arrives — a million one-byte
 * writes cost no more than one large one, where a list of chunks would hold an
 * object per write and shift it out of the front of an ever-longer array.
 */
export class TailBuffer {
  readonly #maxBytes: number;
  #buffer = new Uint8Array(0);
  /** Where the oldest retained byte is in {@link #buffer}. */
  #start = 0;
  /** How many bytes are retained. */
  #length = 0;
  #truncated = false;

  /** Keep at most `maxBytes` bytes. */
  constructor(maxBytes: number) {
    this.#maxBytes = maxBytes;
  }

  /** Whether the cap was reached and leading bytes were discarded. */
  get truncated(): boolean {
    return this.#truncated;
  }

  /** Append `chunk`, dropping the oldest bytes past the cap. */
  push(chunk: Uint8Array): void {
    // Only the newest `maxBytes` of the chunk can survive it.
    const kept = chunk.length > this.#maxBytes
      ? chunk.subarray(chunk.length - this.#maxBytes)
      : chunk;
    if (kept.length < chunk.length) this.#truncated = true;
    // An empty write, or a cap of 0 (a pump that only forwards), keeps nothing.
    if (kept.length === 0) return;
    const needed = this.#length + kept.length;
    if (needed > this.#buffer.length && this.#buffer.length < this.#maxBytes) {
      this.#grow(
        Math.min(this.#maxBytes, Math.max(needed, this.#buffer.length * 2)),
      );
    }
    const overflow = needed - this.#maxBytes;
    if (overflow > 0) {
      this.#start = (this.#start + overflow) % this.#buffer.length;
      this.#length -= overflow;
      this.#truncated = true;
    }
    const capacity = this.#buffer.length;
    const end = (this.#start + this.#length) % capacity;
    const first = Math.min(kept.length, capacity - end);
    this.#buffer.set(kept.subarray(0, first), end);
    this.#buffer.set(kept.subarray(first), 0);
    this.#length += kept.length;
  }

  /** The retained bytes, decoded as UTF-8. */
  text(): string {
    return new TextDecoder().decode(this.#linear());
  }

  /** The retained bytes in order, in a buffer of their own length. */
  #linear(): Uint8Array {
    const out = new Uint8Array(this.#length);
    const first = Math.min(this.#length, this.#buffer.length - this.#start);
    out.set(this.#buffer.subarray(this.#start, this.#start + first));
    out.set(this.#buffer.subarray(0, this.#length - first), first);
    return out;
  }

  /** Move the retained bytes, in order, into a buffer of `capacity` bytes. */
  #grow(capacity: number): void {
    const grown = new Uint8Array(capacity);
    grown.set(this.#linear());
    this.#buffer = grown;
    this.#start = 0;
  }
}

/** A destination for a stream's bytes, such as an open file. */
export interface ChunkWriter {
  /** Write `chunk` after the chunks written before it. */
  write(chunk: Uint8Array): Promise<void>;
}

/**
 * Drain `stream` into `to`, byte for byte: nothing is decoded, captured or
 * echoed. A write that fails stops the read, which closes the pipe on the
 * process writing it, and the failure is returned rather than thrown, so the
 * caller can still wait for that process before reporting it.
 *
 * @param stream The child's stdout.
 * @param to Where its bytes go.
 * @returns The write failure, or `undefined` when every byte was written.
 */
export async function drainStream(
  stream: ReadableStream<Uint8Array>,
  to: ChunkWriter,
): Promise<{ readonly failure: unknown } | undefined> {
  try {
    // Leaving the loop by a throw cancels the stream.
    for await (const chunk of stream) await to.write(chunk);
    return undefined;
  } catch (failure) {
    return { failure };
  }
}
