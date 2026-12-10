// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The output of a run an MCP tool starts.
 *
 * A run tool returns what the run printed. The reporter carries Zuke's own
 * lines — the banner, each target's header and footer, the summary — but a
 * target body prints through the **ambient output sink** instead: the live
 * stdout and stderr of its `$` commands, and its `console.log` and friends (see
 * {@link "../ambient_output.ts".withAmbientOutput}). Outside a sink that is the
 * process's own stdout, which under `zuke mcp` over stdio is the JSON-RPC
 * channel itself. {@link RunOutput} installs one sink for both, so a run's
 * output reaches the caller in the order it was printed and never the protocol
 * stream.
 *
 * What it keeps is bounded: the newest bytes up to a cap, as a command's own
 * capture is (see {@link "../capture.ts".TailBuffer}). And it is masked: the
 * body's bytes never passed through the reporter's redaction, so the text is
 * redacted on the way out with the run's own
 * {@link "../redact.ts".Redactor}, the one every `secret` parameter and every
 * value registered at run time is in, through
 * {@link "../ambient_redactor.ts".RunRedactors}, which also masks every
 * credential-named variable of the environment (see `../credential_env.ts`).
 * Only those values are masked: anything else a target prints — a secret it
 * computed, fetched or read from a file — reaches the caller as printed.
 *
 * Each stream is decoded on its own and kept a whole line at a time, so a
 * write on one stream never lands inside a line of the other: a secret, or a
 * multi-byte character, split across two writes stays whole for the redactor
 * even with the other stream's output between them. Two commands writing to the
 * same stream at once can still interleave within a line.
 *
 * Its commands get no stdin unless given text to write (see
 * {@link "../ambient_output.ts".OutputSink.detachStdin}): over stdio the
 * server's stdin is the client's requests.
 *
 * Once the tool has its text the capture is sealed. A process the run started
 * that outlives it — a service, a command not awaited — keeps printing, and
 * from then on its output goes to the server's log (stderr), redacted, never to
 * stdout. Internal (not a published entrypoint).
 *
 * @module
 */

import {
  type ByteWriter,
  type OutputSink,
  withAmbientOutput,
  writeAll,
} from "../ambient_output.ts";
import { RunRedactors } from "../ambient_redactor.ts";
import {
  DEFAULT_MAX_CAPTURED_BYTES,
  TailBuffer,
  truncatedText,
} from "../capture.ts";
import type { Reporter } from "../reporter.ts";
import { processOutput } from "../stdio.ts";
import type { Configure } from "../tooling.ts";
import {
  type Stream,
  STREAMS,
  type WholeLines,
  wholeLinesPerStream,
} from "../whole_lines.ts";
import { RunOutputSettings } from "./run_output_settings.ts";

const encoder = new TextEncoder();

/** Collects what one run prints, for an MCP tool to return. */
export class RunOutput {
  readonly #maxBytes: number;
  readonly #log: ByteWriter;
  /** The run's redactors, announced by `execute` as each run starts. */
  readonly #redactors: RunRedactors;
  /** What the run printed so far; `undefined` once {@link finish} sealed it. */
  #tail: TailBuffer | undefined;
  /** Each stream, decoded on its own and released a whole line at a time. */
  readonly #lines: Record<Stream, WholeLines>;

  /**
   * @param configure Sets how much is kept, where output goes once sealed and
   *   the environment whose credentials are masked; see
   *   {@link RunOutputSettings}.
   */
  constructor(configure: Configure<RunOutputSettings> = (s) => s) {
    const settings = configure(new RunOutputSettings());
    const maxBytes = settings.maxBytes_ ?? DEFAULT_MAX_CAPTURED_BYTES;
    this.#redactors = new RunRedactors(settings.env_);
    this.#maxBytes = maxBytes;
    this.#log = settings.log_ ?? processOutput().stderr;
    this.#tail = new TailBuffer(maxBytes);
    this.#lines = wholeLinesPerStream(maxBytes, (text) => this.#redact(text));
  }

  /**
   * A capture sealed from the start: everything written to it goes to the log,
   * redacted. For a tool that runs target code but returns no output of it.
   *
   * @param configure Sets up the capture, as the constructor's does.
   */
  static toLog(configure?: Configure<RunOutputSettings>): RunOutput {
    const output = new RunOutput(configure);
    output.finish();
    return output;
  }

  /** The reporter to hand `execute`: its lines are kept with the body's output. */
  readonly reporter: Reporter = {
    info: (line) => this.#write("stdout", encoder.encode(line + "\n")),
    error: (line) => this.#write("stderr", encoder.encode(line + "\n")),
  };

  /** The sink a target body's commands and console write to. */
  readonly output: OutputSink = {
    stdout: this.#writer("stdout"),
    stderr: this.#writer("stderr"),
    detachStdin: true,
  };

  /**
   * Run `fn` with {@link output} as the ambient output sink of its whole async
   * subtree, recording the redactor of every run it starts.
   */
  run<T>(fn: () => Promise<T>): Promise<T> {
    return this.#redactors.run(() => withAmbientOutput(this.output, fn));
  }

  /**
   * Seal the capture and return what the run printed, redacted. Anything
   * written afterwards goes to the log. A second call returns `""`.
   */
  finish(): string {
    const tail = this.#tail;
    if (tail === undefined) return "";
    for (const stream of STREAMS) {
      const rest = this.#lines[stream].end();
      // Ended, so the other stream's unfinished line does not run into it.
      if (rest !== "") tail.push(encoder.encode(rest + "\n"));
    }
    this.#tail = undefined;
    const text = truncatedText(tail.text(), tail.truncated, this.#maxBytes);
    return this.#redact(text).replace(/\n$/, "");
  }

  /** A writer that copies each chunk into the capture or, sealed, the log. */
  #writer(stream: Stream): ByteWriter {
    return {
      writeSync: (p) => {
        // Used before this returns, so the chunk need not be copied.
        this.#write(stream, p);
        return p.length;
      },
    };
  }

  /** Keep `bytes` while capturing; once sealed, forward them to the log. */
  #write(stream: Stream, bytes: Uint8Array): void {
    if (this.#tail !== undefined) {
      // Whole lines only, so the other stream cannot split one.
      const complete = this.#lines[stream].push(bytes);
      if (complete !== "") this.#tail.push(encoder.encode(complete));
      return;
    }
    // Sealed: redacted a write at a time. A secret split across two writes is
    // not matched here, which is the cost of not holding back a live process's
    // output — the log is the operator's, never the caller's.
    try {
      writeAll(
        this.#log,
        encoder.encode(this.#redact(this.#lines[stream].pass(bytes))),
      );
    } catch {
      // best-effort: a broken log must not throw into the process writing it
    }
  }

  /** Mask `text` with the redactor of every run started inside {@link run}. */
  #redact(text: string): string {
    return this.#redactors.redact(text);
  }
}
