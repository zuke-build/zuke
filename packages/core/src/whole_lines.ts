// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * One output stream's bytes, decoded and released a whole line at a time.
 *
 * Masking a secret in a process's output needs the secret whole, but a write
 * ends wherever the writer chose: a value can arrive split across two chunks,
 * and so can a multi-byte character. {@link WholeLines} holds the text after the
 * last newline until the line ends, so whoever masks what it releases always
 * sees complete lines. A capture that keeps a run's output to return later (an
 * MCP run tool's, see `./mcp/run_output.ts`) and a sink that masks it on its way
 * to the process's own stdout (`--mask-output`, see `./masked_output.ts`) both
 * read their streams through it. Internal (not a published entrypoint).
 *
 * @module
 */

/** Decodes one stream and releases its text a whole line at a time. */
export class WholeLines {
  readonly #maxChars: number;
  readonly #mask: (text: string) => string;
  readonly #decoder = new TextDecoder();
  /** The text after the last newline, held until its line ends. */
  #pending = "";

  /**
   * @param maxChars The length an unfinished line is held to once it grows
   *   past twice this: its newest `maxChars` characters (see {@link push}).
   *   Characters, not bytes, on purpose: a character encodes to at least one
   *   byte, so a caller with a byte cap can pass it here and the characters
   *   kept still fill its byte tail, with no encoding needed to count them.
   * @param mask Masks the secrets in a line, applied before an overlong line
   *   is cut so that no secret is split by the cut.
   */
  constructor(maxChars: number, mask: (text: string) => string) {
    this.#maxChars = maxChars;
    this.#mask = mask;
  }

  /**
   * Add `bytes` and return the text they release: every line they complete,
   * each ending in its newline, or `""` when they complete none.
   *
   * A line that never ends is held to bounded memory and linear time: once it
   * grows past twice `maxChars` it is masked, all but its newest `maxChars`
   * characters are released, and the rest is held. Masked first, so a secret
   * the cut would split has already been replaced whole; one still arriving
   * lies inside the part held, unless it is longer than `maxChars`.
   */
  push(bytes: Uint8Array): string {
    const text = this.#decoder.decode(bytes, { stream: true });
    const newline = text.lastIndexOf("\n");
    let released = "";
    if (newline === -1) {
      this.#pending += text;
    } else {
      released = this.#pending + text.slice(0, newline + 1);
      this.#pending = text.slice(newline + 1);
    }
    if (this.#pending.length > 2 * this.#maxChars) {
      const masked = this.#mask(this.#pending);
      const cut = Math.max(0, masked.length - this.#maxChars);
      released += masked.slice(0, cut);
      this.#pending = masked.slice(cut);
    }
    return released;
  }

  /**
   * Decode `bytes` without holding anything back, for output that is passed
   * on a write at a time once nothing waits for whole lines.
   */
  pass(bytes: Uint8Array): string {
    return this.#decoder.decode(bytes, { stream: true });
  }

  /**
   * End the line in progress: return the held text and any partial character,
   * or `""` when there is none. The stream may carry on afterwards.
   */
  end(): string {
    const rest = this.#pending + this.#decoder.decode();
    this.#pending = "";
    return rest;
  }
}

/** The streams a process writes to, each read through its own {@link WholeLines}. */
export type Stream = "stdout" | "stderr";

/** Both streams, in the order their unfinished lines are released at the end. */
export const STREAMS: readonly Stream[] = ["stdout", "stderr"];

/**
 * One {@link WholeLines} per {@link Stream}, each holding an unfinished line to
 * `maxChars` and masking it with `mask` before a cut.
 */
export function wholeLinesPerStream(
  maxChars: number,
  mask: (text: string) => string,
): Record<Stream, WholeLines> {
  return {
    stdout: new WholeLines(maxChars, mask),
    stderr: new WholeLines(maxChars, mask),
  };
}
