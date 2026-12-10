// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * A run's own output, masked on its way to the process's stdout and stderr:
 * the CLI's `--mask-output`.
 *
 * The reporter masks every line Zuke prints, but a target body prints through
 * the **ambient output sink** instead — the live output of its `$` commands and
 * its `console.log` and friends (see {@link "./ambient_output.ts".withAmbientOutput})
 * — which an ordinary run passes to the terminal as it is. {@link MaskedOutput}
 * installs a sink for the run that masks that output with the run's own
 * {@link Redactor} — the one every `secret` parameter and every value
 * registered at run time is in — before it reaches the process's streams.
 *
 * It exists for the process that holds the secrets to do the masking. `zuke mcp
 * --registry` spawns a registered build and returns what it printed, but holds
 * none of that build's secrets; the child, run with `--mask-output`, masks its
 * own. The single-build server masks the same output in-process
 * (`./mcp/run_output.ts`).
 *
 * Output is released a whole line at a time per stream (see
 * {@link "./whole_lines.ts".WholeLines}), so a secret split across two writes is
 * masked whole; a line still unfinished when the run ends is released then. A
 * process the run started that outlives it keeps writing through the sink, and
 * stays masked. Only the values registered when a line is released are masked
 * in it: unlike the MCP capture, which masks once the run is over, a value
 * registered after it was printed is not, and anything else a body prints is
 * passed on as it was printed. Internal (not a published entrypoint).
 *
 * @module
 */

import {
  ambientOutput,
  type ByteWriter,
  type OutputSink,
  withAmbientOutput,
  writeAll,
} from "./ambient_output.ts";
import { withRunRedactors } from "./ambient_redactor.ts";
import { DEFAULT_MAX_CAPTURED_BYTES } from "./capture.ts";
import type { Redactor } from "./redact.ts";
import { WholeLines } from "./whole_lines.ts";

const encoder = new TextEncoder();

/** The streams output arrives on, each released a whole line at a time. */
type Stream = "stdout" | "stderr";

/** Masks what a run's target bodies print before it reaches `to`. */
export class MaskedOutput {
  readonly #to: OutputSink;
  /** The run's redactors, announced by `execute` as each run starts. */
  readonly #redactors: Redactor[] = [];
  /** Each stream, decoded on its own and released a whole line at a time. */
  readonly #lines: Record<Stream, WholeLines>;

  /**
   * @param to Where masked output goes: by default where it would have gone
   *   unmasked, the enclosing output sink or else the process's own streams.
   * @param maxLineChars The longest unfinished line held whole; past twice
   *   this, only its newest `maxLineChars` characters are kept.
   */
  constructor(
    to: OutputSink = ambientOutput(),
    maxLineChars: number = DEFAULT_MAX_CAPTURED_BYTES,
  ) {
    this.#to = to;
    this.#lines = {
      stdout: new WholeLines(maxLineChars),
      stderr: new WholeLines(maxLineChars),
    };
  }

  /**
   * Run `fn` with this sink as the ambient output of its whole async subtree,
   * recording the redactor of every run it starts, then release what is left
   * of each stream's last line. Returns `fn`'s result.
   */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await withRunRedactors(
        this.#redactors,
        () => withAmbientOutput(this.#sink, fn),
      );
    } finally {
      for (const stream of ["stdout", "stderr"] as const) {
        this.#release(stream, this.#lines[stream].end());
      }
    }
  }

  /** The sink a target body's commands and console write to. */
  readonly #sink: OutputSink = {
    stdout: this.#writer("stdout"),
    stderr: this.#writer("stderr"),
  };

  /** A writer that masks each complete line before passing it on. */
  #writer(stream: Stream): ByteWriter {
    return {
      writeSync: (p) => {
        this.#release(stream, this.#lines[stream].push(p));
        return p.length;
      },
    };
  }

  /** Mask `text` with every run's redactor and write it to `stream`. */
  #release(stream: Stream, text: string): void {
    if (text === "") return;
    let out = text;
    // A run masks with its own redactor; a body that embeds `execute` adds its
    // run's, applied after.
    for (const redactor of this.#redactors) out = redactor.redact(out);
    writeAll(this.#to[stream], encoder.encode(out));
  }
}
