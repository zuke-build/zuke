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
  readonly #decoder = new TextDecoder();
  /** The text after the last newline, held until its line ends. */
  #pending = "";

  /**
   * @param maxChars The length an unfinished line is kept to once it grows
   *   past twice this: its newest `maxChars` characters (see {@link push}).
   */
  constructor(maxChars: number) {
    this.#maxChars = maxChars;
  }

  /**
   * Add `bytes` and return every line they complete, each ending in its
   * newline, or `""` when they complete none.
   *
   * A line that never ends is kept to its newest `maxChars` characters once it
   * grows past twice that, so it costs bounded memory and linear time. Its
   * front is dropped rather than released: released, a secret straddling the
   * cut would reach the output in two halves neither of which matches it.
   */
  push(bytes: Uint8Array): string {
    const text = this.#decoder.decode(bytes, { stream: true });
    const newline = text.lastIndexOf("\n");
    let complete = "";
    if (newline === -1) {
      this.#pending += text;
    } else {
      complete = this.#pending + text.slice(0, newline + 1);
      this.#pending = text.slice(newline + 1);
    }
    if (this.#pending.length > 2 * this.#maxChars) {
      this.#pending = this.#pending.slice(-this.#maxChars);
    }
    return complete;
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
