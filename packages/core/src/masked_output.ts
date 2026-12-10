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
 * {@link "./redact.ts".Redactor} — the one every `secret` parameter and every
 * value registered at run time is in — before it reaches the process's
 * streams, through {@link "./ambient_redactor.ts".RunRedactors}.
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
 * stays masked. Two processes writing to the same stream at once can still
 * interleave within a line, and a secret one of them splits across two writes
 * is then not matched.
 *
 * It covers what reaches the sink: a body's `$` commands and tool wrappers,
 * its console, and services it starts with `Command.spawn`. A process a body
 * starts itself through `ProcessTasks` with an inherited stream, or a direct
 * write to `process.stdout`, does not pass through it.
 *
 * Only the values registered when a line is released are masked in it: unlike
 * the MCP capture, which masks once the run is over, a value registered after
 * it was printed is not. The environment's credential-named variables are
 * masked too (see `./credential_env.ts`), and anything else a body prints is
 * passed on as it was
 * printed. Internal (not a published entrypoint).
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
import { RunRedactors } from "./ambient_redactor.ts";
import type { Environment } from "./credential_env.ts";
import { DEFAULT_MAX_CAPTURED_BYTES } from "./capture.ts";
import { detectCiHost } from "./host.ts";
import {
  type Stream,
  STREAMS,
  type WholeLines,
  wholeLinesPerStream,
} from "./whole_lines.ts";

const encoder = new TextEncoder();

/** The GitHub Actions workflow command that registers a value to mask. */
const ADD_MASK_DIRECTIVE = "::add-mask::";

/** Masks what a run's target bodies print before it reaches `to`. */
export class MaskedOutput {
  readonly #to: OutputSink;
  /** The run's redactors, announced by `execute` as each run starts. */
  readonly #redactors: RunRedactors;
  /** Each stream, decoded on its own and released a whole line at a time. */
  readonly #lines: Record<Stream, WholeLines>;
  /** Whether the output is a GitHub Actions runner's log (see {@link #mask}). */
  readonly #runner: boolean;

  /**
   * @param to Where masked output goes: by default where it would have gone
   *   unmasked, the enclosing output sink or else the process's own streams.
   * @param maxLineChars How much of an unfinished line is held: past twice
   *   this, all but its newest `maxLineChars` characters are released, masked.
   * @param runner Whether the output is a GitHub Actions runner's log, which
   *   is so when the run is on Actions: there each `::add-mask::` line is
   *   passed on as printed, for the runner to learn the value it masks.
   * @param env The environment whose credentials are masked too (see
   *   `./credential_env.ts`); the process's own by default.
   */
  constructor(
    to: OutputSink = ambientOutput(),
    maxLineChars: number = DEFAULT_MAX_CAPTURED_BYTES,
    runner: boolean = detectCiHost() === "github",
    env?: Environment,
  ) {
    this.#redactors = new RunRedactors(env);
    this.#to = to;
    this.#runner = runner;
    this.#lines = wholeLinesPerStream(maxLineChars, (text) => this.#mask(text));
  }

  /**
   * Run `fn` with this sink as the ambient output of its whole async subtree,
   * recording the redactor of every run it starts, then release what is left
   * of each stream's last line. Returns `fn`'s result.
   */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await this.#redactors.run(() => withAmbientOutput(this.#sink, fn));
    } finally {
      for (const stream of STREAMS) {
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

  /**
   * Mask `text` with the redactor of every run started inside {@link run}: a
   * run masks with its own, and a body that embeds `execute` adds its run's,
   * applied after. For text the run's output did not carry, such as an error
   * that escaped it.
   */
  redact(text: string): string {
    return this.#redactors.redact(text);
  }

  /**
   * Mask `text`, a run of whole lines, for the output. On a runner's log an
   * `::add-mask::` line is left as printed: masked, it would register the
   * placeholder rather than the value, and the runner would stop masking the
   * value in what does not pass through here. The runner hides the directive's
   * own value. Anywhere else, such as a registry run's MCP client, it is
   * masked like every other line.
   */
  #mask(text: string): string {
    if (!this.#runner) return this.redact(text);
    return text.split("\n")
      .map((line) =>
        line.startsWith(ADD_MASK_DIRECTIVE) ? line : this.redact(line)
      )
      .join("\n");
  }

  /** Mask `text` and write it to `stream`. */
  #release(stream: Stream, text: string): void {
    if (text === "") return;
    writeAll(this.#to[stream], encoder.encode(this.#mask(text)));
  }
}
