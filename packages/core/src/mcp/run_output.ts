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
 * redacted on the way out with the run's own {@link Redactor}, the one every
 * `secret` parameter and every value registered at run time is in.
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
import { withRunRedactors } from "../ambient_redactor.ts";
import {
  DEFAULT_MAX_CAPTURED_BYTES,
  TailBuffer,
  truncationNotice,
} from "../capture.ts";
import type { Redactor } from "../redact.ts";
import type { Reporter } from "../reporter.ts";
import { processOutput } from "../stdio.ts";

const encoder = new TextEncoder();

/** The streams output arrives on, each decoded on its own once forwarded. */
type Stream = "stdout" | "stderr";

/** Collects what one run prints, for an MCP tool to return. */
export class RunOutput {
  readonly #maxBytes: number;
  readonly #log: ByteWriter;
  /** The run's redactors, announced by `execute` as each run starts. */
  readonly #redactors: Redactor[] = [];
  /** What the run printed so far; `undefined` once {@link finish} sealed it. */
  #tail: TailBuffer | undefined;
  /** One decoder per stream, so a character split across writes survives. */
  readonly #decoders = {
    stdout: new TextDecoder(),
    stderr: new TextDecoder(),
  };

  /**
   * @param maxBytes The most bytes kept; older output is dropped first.
   * @param log Where output goes once sealed: the server's log, stderr.
   */
  constructor(
    maxBytes: number = DEFAULT_MAX_CAPTURED_BYTES,
    log: ByteWriter = processOutput().stderr,
  ) {
    this.#maxBytes = maxBytes;
    this.#log = log;
    this.#tail = new TailBuffer(maxBytes);
  }

  /**
   * A capture sealed from the start: everything written to it goes to the log,
   * redacted. For a tool that runs target code but returns no output of it.
   */
  static toLog(log?: ByteWriter): RunOutput {
    const output = new RunOutput(DEFAULT_MAX_CAPTURED_BYTES, log);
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
  };

  /**
   * Run `fn` with {@link output} as the ambient output sink of its whole async
   * subtree, recording the redactor of every run it starts.
   */
  run<T>(fn: () => Promise<T>): Promise<T> {
    return withRunRedactors(
      this.#redactors,
      () => withAmbientOutput(this.output, fn),
    );
  }

  /**
   * Seal the capture and return what the run printed, redacted. Anything
   * written afterwards goes to the log. A second call returns `""`.
   */
  finish(): string {
    const tail = this.#tail;
    if (tail === undefined) return "";
    this.#tail = undefined;
    let text = tail.text();
    if (tail.truncated) {
      // The cut is made at a byte, so the first line is a fragment — possibly
      // of a secret, which no pattern would then match. Drop it whole.
      const newline = text.indexOf("\n");
      text = `${truncationNotice(this.#maxBytes)}\n` +
        (newline === -1 ? "" : text.slice(newline + 1));
    }
    return this.#redact(text).replace(/\n$/, "");
  }

  /** A writer that copies each chunk into the capture or, sealed, the log. */
  #writer(stream: Stream): ByteWriter {
    return {
      writeSync: (p) => {
        // Copied: the stream may reuse the chunk's memory for its next read.
        this.#write(stream, p.slice());
        return p.length;
      },
    };
  }

  /** Keep `bytes` while capturing; once sealed, forward them to the log. */
  #write(stream: Stream, bytes: Uint8Array): void {
    if (this.#tail !== undefined) {
      this.#tail.push(bytes);
      return;
    }
    // Sealed: redacted a write at a time. A secret split across two writes is
    // not matched here, which is the cost of not holding back a live process's
    // output — the log is the operator's, never the caller's.
    const text = this.#decoders[stream].decode(bytes, { stream: true });
    try {
      writeAll(this.#log, encoder.encode(this.#redact(text)));
    } catch {
      // best-effort: a broken log must not throw into the process writing it
    }
  }

  /**
   * Mask `text` with every run's redactor. A run tool starts one run, so there
   * is one; a target body that embeds `execute` adds its own, applied after.
   */
  #redact(text: string): string {
    let out = text;
    for (const redactor of this.#redactors) out = redactor.redact(out);
    return out;
  }
}
