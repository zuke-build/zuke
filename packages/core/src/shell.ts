// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Ergonomic process execution, exposed as the `$`
 * tagged template.
 *
 * ```ts
 * await $`deno test -A`;                            // throws on non-zero exit
 * const out = await $`git rev-parse HEAD`.text();   // trimmed stdout
 * const code = await $`flaky-cmd`.noThrow().code();  // exit code, no throw
 * await $`build`.env({ NODE_ENV: "prod" }).cwd("./app");
 * ```
 *
 * Interpolated values become *discrete argv entries* — they are never spliced
 * into a shell string — so there is no shell-injection surface. Arrays expand
 * to multiple arguments.
 *
 * @module
 */

import type { AbsolutePath, PathLike } from "./path.ts";
import { ambientSignal } from "./ambient_signal.ts";
import { ambientEcho } from "./ambient_echo.ts";
import {
  ambientOutput,
  type OutputSink,
  scopedOutput,
} from "./ambient_output.ts";
import { redactLine } from "./ambient_redactor.ts";
import { type ChildProcess, spawnProcess } from "./process.ts";
import type { CommandStatus, Signal } from "./signal.ts";
import { terminateProcess, TERMINATION_GRACE_MS } from "./terminate.ts";
import {
  type Captured,
  captureStream,
  checkMaxCapturedBytes,
  DEFAULT_MAX_CAPTURED_BYTES,
  drainStream,
  truncatedText,
} from "./capture.ts";
import { WriteSettings } from "./file_settings.ts";
import { openForWrite, type WritableFile } from "./fs.ts";
import { messageOf } from "./internal.ts";
import type { Configure } from "./tooling.ts";

/** What stdout leaves to capture when {@link Command.stdoutToFile} took it. */
const NOTHING_CAPTURED: Captured = { text: "", truncated: false };

/**
 * The stdin a child gets when nothing is written to it: none under a sink that
 * detaches it (an MCP run's, whose stdin carries the client's requests), else
 * the parent's. The one place `$` and `.spawn()` decide it.
 */
function inheritedStdin(sink: OutputSink | undefined): "null" | "inherit" {
  return sink?.detachStdin === true ? "null" : "inherit";
}

/**
 * Split an already-written command string into argv with POSIX quoting rules —
 * for input that arrives as one line (a `package.json` script, a Makefile
 * recipe) rather than being constructed with `$`.
 */
export type { ChildProcess } from "./process.ts";
export type { CommandStatus, Signal } from "./signal.ts";
export { ShellArgsError, splitShellArgs } from "./split_args.ts";

/**
 * Render an argv as one POSIX shell command line that parses back into the
 * same argv — the inverse of `splitShellArgs`, for a command an operator pastes
 * or a script runs through `sh`.
 */
export { joinShellArgs } from "./join_args.ts";

/** A value that may be interpolated into a `$` template. */
export type Interpolatable =
  | string
  | number
  | AbsolutePath
  | Array<string | number | AbsolutePath>;

/** Raised when a command exits non-zero and throwing was not suppressed. */
export class CommandError extends Error {
  /** The error name. */
  override name = "CommandError";
  /** The command line that failed (argv joined by spaces). */
  readonly command: string;
  /** The process exit code. */
  readonly code: number;
  /** Captured stderr, if any. */
  readonly stderr: string;
  /** Build the error from the failed command line, exit code, and stderr. */
  constructor(
    command: string,
    code: number,
    stderr: string,
  ) {
    super(
      `Command failed (exit ${code}): ${command}` +
        (stderr ? `\n${stderr.trimEnd()}` : ""),
    );
    this.command = command;
    this.code = code;
    this.stderr = stderr;
  }
}

/**
 * Raised when a command is killed for exceeding its {@link Command.killAfter}
 * budget. Thrown regardless of {@link Command.noThrow}, since a timeout is a
 * distinct, exceptional outcome from a normal non-zero exit.
 */
export class CommandTimeoutError extends Error {
  /** The error name. */
  override name = "CommandTimeoutError";
  /** The command line that timed out (argv joined by spaces). */
  readonly command: string;
  /** The elapsed-time budget, in milliseconds, that was exceeded. */
  readonly timeoutMs: number;
  /** Build the error from the command line and the elapsed-time budget. */
  constructor(
    command: string,
    timeoutMs: number,
  ) {
    super(`Command timed out after ${timeoutMs}ms: ${command}`);
    this.command = command;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Raised when the file a command's stdout is sent to ({@link
 * Command.stdoutToFile}) cannot be opened. The command has not run. Its
 * `cause` is the file system's own error, such as a missing directory, so the
 * message names the file rather than reading as a tool that was not found.
 */
export class StdoutFileError extends Error {
  /** The error name. */
  override name = "StdoutFileError";
  /** The command line that was not run, redirect included. */
  readonly command: string;
  /** The file that could not be opened. */
  readonly path: string;
  /** Build the error from the command line, the file and why it failed. */
  constructor(command: string, path: string, cause: unknown) {
    super(
      redactLine(
        `Cannot write the output of ${command}: ${path} could not be ` +
          `opened (${messageOf(cause)}). The command was not run.`,
      ),
      { cause },
    );
    this.command = command;
    this.path = path;
  }
}

/** The resolved result of a command, available when awaiting a {@link Command}. */
export class CommandOutput {
  /** The process exit code. */
  readonly code: number;
  /** Captured standard output. */
  readonly stdout: string;
  /** Captured standard error. */
  readonly stderr: string;
  /**
   * Whether either captured stream hit the capture cap, in which case it holds
   * only its tail — the newest bytes — and its beginning is gone. See
   * {@link Command.maxCapturedBytes}.
   */
  readonly truncated: boolean;
  /** The per-stream capture cap that applied, in bytes. */
  readonly maxCapturedBytes: number;
  /** Build the output from the process exit code and captured streams. */
  constructor(
    code: number,
    stdout: string,
    stderr: string,
    truncated: boolean = false,
    maxCapturedBytes: number = DEFAULT_MAX_CAPTURED_BYTES,
  ) {
    this.code = code;
    this.stdout = stdout;
    this.stderr = stderr;
    this.truncated = truncated;
    this.maxCapturedBytes = maxCapturedBytes;
  }

  /**
   * Trimmed stdout, prefixed with a one-line notice when {@link truncated} — so
   * a caller reading the output cannot mistake a tail for the whole of it. A
   * truncated capture also loses its first line, which the cap cut part-way
   * (so output with no newline at all reads as the notice alone); read
   * {@link stdout} for the raw tail.
   */
  text(): string {
    return truncatedText(
      this.stdout,
      this.truncated,
      this.maxCapturedBytes,
    ).trim();
  }
}

/**
 * A long-lived process started with {@link Command.spawn} — the handle a
 * {@link https://jsr.io/@zuke/core service} keeps alive. Unlike awaiting a
 * {@link Command}, spawning does not wait for the process to exit; call
 * {@link SpawnedProcess.stop} to terminate it (which is also the default
 * service teardown). Its stdout/stderr are inherited so the process's own
 * output is visible, except while its target runs alongside others: then the
 * output goes to that target's block, and passes through live once the block
 * has been printed.
 */
export class SpawnedProcess {
  /** The child, or `undefined` for a no-op stub (a deep-dry-run echo). */
  readonly #child?: ChildProcess;

  /** The command line the process was started with (argv joined by spaces). */
  readonly commandLine: string;

  /** Wrap a spawned child process (or none, for a stub) and its command line. */
  constructor(
    child: ChildProcess | undefined,
    commandLine: string,
  ) {
    this.commandLine = commandLine;
    this.#child = child;
  }

  /** The operating-system process id (`-1` for a dry-run stub). */
  get pid(): number {
    return this.#child?.pid ?? -1;
  }

  /** Resolves when the process exits (immediate success for a dry-run stub). */
  get status(): Promise<CommandStatus> {
    return this.#child?.status ??
      Promise.resolve({ success: true, code: 0, signal: null });
  }

  /**
   * Terminate the process and wait for it to exit. Sends `signal` (default
   * `SIGTERM`); if the process has not exited within `graceMs` (default 5s), it
   * escalates to `SIGKILL` so a process that ignores `SIGTERM` cannot hang
   * teardown. A process that has already exited is treated as stopped. A
   * dry-run stub (no child) is a no-op. Rejects with the reason for a process
   * that could not be started, where that was not already thrown by `spawn`.
   */
  stop(
    signal: Signal = "SIGTERM",
    graceMs: number = TERMINATION_GRACE_MS,
  ): Promise<void> {
    const child = this.#child;
    if (child === undefined) return Promise.resolve(); // stub: nothing to stop.
    // A child that never started has nothing to stop either, but it does
    // have a reason, and this is the last place it can be told: on a runtime
    // that learns of it late, nothing was thrown when it was spawned.
    if (child.pid === -1) return child.status.then(() => {});
    return terminateProcess(child, signal, graceMs);
  }
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

/**
 * A lazily-executed command. Built by the `$` tagged template. The process does
 * not start until the command is awaited or a terminal method (`text`, `lines`,
 * `code`) is called; the result is memoised so repeated reads are cheap.
 */
export class Command implements PromiseLike<CommandOutput> {
  #argv: string[];
  #env: Record<string, string> = {};
  #cwd?: string;
  #throwOnError = true;
  #quiet = false;
  #capturing = false;
  #timeoutMs?: number;
  #signal?: AbortSignal;
  /** Text to write to the child's stdin, or `undefined` to inherit it. */
  #stdin: string | undefined;
  /** Where {@link stdoutToFile} sends stdout, or `undefined` to capture it. */
  #stdoutFile?: {
    readonly path: string;
    readonly configure: Configure<WriteSettings>;
  };
  /** {@link stdoutToFile}'s settings, resolved on first use, then kept. */
  #stdoutSettings?: WriteSettings;

  #maxCapturedBytes = DEFAULT_MAX_CAPTURED_BYTES;
  #result?: Promise<RunResult>;

  /** Build a command from a discrete argv array (binary first). */
  constructor(argv: string[]) {
    this.#argv = argv;
  }

  /** Merge additional environment variables. */
  env(record: Record<string, string>): this {
    this.#env = { ...this.#env, ...record };
    return this;
  }

  /** Set the working directory for the process. */
  cwd(path: PathLike): this {
    this.#cwd = String(path);
    return this;
  }

  /** Do not throw on a non-zero exit; combine with {@link code}. */
  noThrow(): this {
    this.#throwOnError = false;
    return this;
  }

  /** Suppress live stdout/stderr streaming to the terminal. */
  quiet(): this {
    this.#quiet = true;
    return this;
  }

  /**
   * Kill the process if it runs longer than `ms` milliseconds, raising a
   * {@link CommandTimeoutError}. Fires even under {@link noThrow}.
   */
  killAfter(ms: number): this {
    this.#timeoutMs = ms;
    return this;
  }

  /**
   * Write `text` to the child's standard input, then close it.
   *
   * The reason this exists is credentials. A tool that takes a password or token
   * as an argument puts it in the process table, where any local user reading
   * `/proc` or running `ps` can see it, and in whatever transcript the command
   * line is echoed into. Tools that care offer a stdin form instead — `docker
   * login --password-stdin` is the canonical one — and without this there was no
   * way to use it: the secret had nowhere to go but argv.
   *
   * The text never reaches {@link Command.commandLine}, because it is not part
   * of the command line. That is the point, not a side effect.
   *
   * Only affects the run paths. A {@link Command.spawn}ed long-running process
   * keeps its inherited stdin, since a service that reads from the terminal is a
   * different thing from a one-shot that takes a secret.
   */
  stdin(text: string): this {
    this.#stdin = text;
    return this;
  }

  /**
   * Write the process's stdout to the file at `path`, as the shell's `cmd >
   * path` does: byte for byte, as it arrives, neither echoed to the terminal
   * nor captured, so {@link CommandOutput.stdout} is empty and a binary or
   * multi-gigabyte output is written whole. stderr streams and is captured as
   * usual. `configure` takes the {@link WriteSettings} `FileTasks.writeText`
   * takes: `(s) => s.append()` adds to the file, as `>>` does.
   *
   * The file is opened before the process starts, so a path that cannot be
   * written fails the command without running it; once open, it is replaced
   * (or added to) even if the process then fails, as the shell's redirect is.
   * A relative `path` resolves against the build's working directory, not
   * {@link cwd}. A dry run writes nothing.
   *
   * Whatever reads stdout sees none: `.text()` is empty, and a tool wrapper
   * that parses its output or registers the secrets it prints for redaction
   * gets nothing to work on. So send a credential-printing command's output
   * to a file only when nothing will print that file.
   *
   * @throws {StdoutFileError} When the file cannot be opened.
   *
   * Only affects the run paths, as {@link stdin} does.
   *
   * ```ts
   * await $`marked-man man/marked.1.md`.stdoutToFile("man/marked.1");
   * ```
   */
  stdoutToFile(
    path: PathLike,
    configure: Configure<WriteSettings> = (s) => s,
  ): this {
    this.#stdoutFile = { path: String(path), configure };
    this.#stdoutSettings = undefined;
    return this;
  }

  /**
   * Cap how much of **each** captured stream is kept in memory, in bytes
   * (default 8 MiB). Capture keeps the newest bytes: once the cap is reached the
   * oldest are dropped, {@link CommandOutput.truncated} is set, and
   * {@link CommandOutput.text} prefixes a notice. Raise it for a command whose
   * whole output you must parse; lower it to bound a chatty one. Live streaming
   * to the terminal is never capped — every byte still reaches it.
   *
   * @throws {RangeError} If `bytes` is not a positive whole number.
   */
  maxCapturedBytes(bytes: number): this {
    checkMaxCapturedBytes(bytes);
    this.#maxCapturedBytes = bytes;
    return this;
  }

  /**
   * Terminate the process (via `SIGTERM`) when `signal` aborts — for example
   * when the enclosing run is cancelled. Overrides the executor's ambient
   * run signal for this command. Composes with {@link killAfter}: either the
   * timeout or the abort kills the process, whichever fires first.
   */
  signal(signal: AbortSignal): this {
    this.#signal = signal;
    return this;
  }

  /**
   * The command line, for diagnostics — argv joined by spaces, then the
   * {@link stdoutToFile} redirect as the shell writes it, with the resolved
   * value of every `secret` parameter of the enclosing run masked. This is the
   * only rendered form of the command (the echo under `--dry-run`, a
   * {@link CommandError} message), so a secret passed as an argv token cannot
   * leak through one. The argv given to the operating system is unchanged.
   */
  get commandLine(): string {
    const target = this.#stdoutFile;
    const redirect = target === undefined
      ? ""
      : ` ${this.#resolvedStdout(target).append_ ? ">>" : ">"} ${target.path}`;
    return redactLine(this.#argv.join(" ") + redirect);
  }

  #run(): Promise<RunResult> {
    if (!this.#result) this.#result = this.#dispatch();
    return this.#result;
  }

  /**
   * Under a deep dry run (an ambient echo sink is installed), report the resolved
   * command line and resolve to an empty success without spawning; otherwise run
   * the process for real.
   */
  #dispatch(): Promise<RunResult> {
    const echo = ambientEcho();
    if (echo !== undefined) {
      echo(this.commandLine);
      return Promise.resolve({
        code: 0,
        stdout: "",
        stderr: "",
        truncated: false,
      });
    }
    return this.#spawn();
  }

  async #spawn(): Promise<RunResult> {
    const [cmd, ...args] = this.#argv;
    if (!cmd) throw new Error("Cannot run an empty command.");

    const ms = this.#timeoutMs;
    // `timedOut` distinguishes a timeout kill from an ordinary non-zero exit so
    // we can raise a dedicated error.
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Opened first, as the shell opens a redirect's target before the command
    // runs: a path that cannot be written fails here, with nothing started.
    const file = await this.#openStdoutFile();
    let written: { readonly failure: unknown } | undefined;
    let completed = false;

    try {
      const child = spawnProcess(cmd, {
        args,
        cwd: this.#cwd,
        env: this.#env,
        // Piped only when there is something to write: otherwise the child keeps
        // the inherited stdin it has always had, so a tool that prompts still
        // works.
        // A sink that detaches stdin (an MCP run's) gives it none at all.
        stdin: this.#stdin !== undefined
          ? "piped"
          : inheritedStdin(scopedOutput()),
        stdout: "piped",
        stderr: "piped",
        // Cancellation (an explicit `.signal()`, else the executor's ambient run
        // signal) terminates the child too, independently of the timeout below,
        // and so does the timeout: both reach everything the command started.
        tree: true,
        signal: this.#signal ?? ambientSignal(),
      });

      // A timeout terminates the child itself rather than aborting the spawn
      // signal, because that only ever delivers SIGTERM: a child that ignores it
      // would keep the streams open and hang the run forever. The escalating
      // sequence guarantees the process dies and this promise settles.
      if (ms !== undefined) {
        timer = setTimeout(() => {
          timedOut = true;
          void terminateProcess(child);
        }, ms);
      }

      // When capturing programmatically, don't echo stdout to the terminal.
      const streamStdout = !this.#quiet && !this.#capturing;
      const streamStderr = !this.#quiet;

      // Capture is bounded (per stream) so a runaway child cannot grow the buffer
      // until the run dies; the tee to the terminal above stays unbounded.
      const cap = this.#maxCapturedBytes;
      // The terminal, or the target's own buffer when targets run concurrently,
      // so this output stays inside its target's block.
      const out = ambientOutput();
      // Written *concurrently* with the captures, not before them. A child that
      // writes more than a pipe buffer holds before reading its input would
      // block on its own output while this blocked on the write, and neither
      // side would ever move.
      const [stdout, stderr] = await Promise.all([
        file === undefined
          ? captureStream(child.stdout, streamStdout ? out.stdout : null, cap)
          : drainStream(child.stdout, file).then((failed) => {
            written = failed;
            return NOTHING_CAPTURED;
          }),
        captureStream(child.stderr, streamStderr ? out.stderr : null, cap),
        this.#writeStdin(child),
      ]);
      const status = await child.status;
      if (timedOut && ms !== undefined) {
        throw new CommandTimeoutError(this.commandLine, ms);
      }
      // A write that failed is reported once the process has exited, so a
      // full disk is not mistaken for the tool's own failure.
      if (written !== undefined) throw written.failure;
      completed = true;
      return {
        code: status.code,
        stdout: stdout.text,
        stderr: stderr.text,
        truncated: stdout.truncated || stderr.truncated,
      };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      // A close that fails reports itself only when nothing else already has:
      // it must not hide a timeout or a failed write behind it.
      await file?.close().catch((error) => {
        if (!completed) return;
        throw error;
      });
    }
  }

  /**
   * `target`'s settings, from its lambda run once: the redirect the command
   * line shows and the one the file is opened with are always the same.
   */
  #resolvedStdout(target: {
    readonly configure: Configure<WriteSettings>;
  }): WriteSettings {
    this.#stdoutSettings ??= target.configure(new WriteSettings());
    return this.#stdoutSettings;
  }

  /** Open the {@link stdoutToFile} target, or `undefined` when there is none. */
  async #openStdoutFile(): Promise<WritableFile | undefined> {
    const target = this.#stdoutFile;
    if (target === undefined) return undefined;
    const s = this.#resolvedStdout(target);
    try {
      return await openForWrite(target.path, s.mode_, s.createNew_, s.append_);
    } catch (error) {
      throw new StdoutFileError(this.commandLine, target.path, error);
    }
  }

  /**
   * Write the configured stdin text to `child` and close the stream, or do
   * nothing when none was configured.
   *
   * Closing is what matters: a tool reading its credential from stdin waits for
   * end-of-input, so leaving the stream open hangs the run rather than failing
   * it. The close therefore happens even when the write does not.
   */
  async #writeStdin(child: ChildProcess): Promise<void> {
    const text = this.#stdin;
    if (text === undefined) return;
    const writer = child.stdin.getWriter();
    try {
      await writer.write(new TextEncoder().encode(text));
    } finally {
      await writer.close().catch(() => {});
    }
  }

  #maybeThrow(r: RunResult): void {
    if (r.code !== 0 && this.#throwOnError) {
      throw new CommandError(this.commandLine, r.code, r.stderr);
    }
  }

  /** Await support: run the command and resolve to a {@link CommandOutput}. */
  then<TResult1 = CommandOutput, TResult2 = never>(
    onfulfilled?:
      | ((value: CommandOutput) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?:
      | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
      | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.#output().then(onfulfilled, onrejected);
  }

  async #output(): Promise<CommandOutput> {
    const r = await this.#run();
    this.#maybeThrow(r);
    return new CommandOutput(
      r.code,
      r.stdout,
      r.stderr,
      r.truncated,
      this.#maxCapturedBytes,
    );
  }

  /**
   * Run and resolve to trimmed stdout — prefixed with a truncation notice if the
   * capture cap was hit. Throws on non-zero unless `noThrow`.
   */
  async text(): Promise<string> {
    this.#capturing = true;
    return (await this.#output()).text();
  }

  /** Run and resolve to stdout split into lines (trailing blank dropped). */
  async lines(): Promise<string[]> {
    const text = await this.text();
    return text.length === 0 ? [] : text.split("\n");
  }

  /** Run and resolve to the numeric exit code. Never throws on non-zero. */
  async code(): Promise<number> {
    const r = await this.#run();
    return r.code;
  }

  /**
   * Start the command as a long-lived process **without** waiting for it to
   * exit, returning a {@link SpawnedProcess} handle. Use this for a service —
   * a dev server, a database, `docker compose up` — that must keep running
   * while other targets execute; stop it with {@link SpawnedProcess.stop}.
   * stdout/stderr are inherited so the process's output is visible. Inside a
   * target that runs alongside others they are piped into that target's block
   * instead, so the service's output does not land in another target's block.
   * A piped service is not attached to a terminal, so it may drop colours or
   * buffer its output, and one still running when the build exits loses its
   * output stream: stop it in teardown rather than leaving it behind.
   */
  spawn(): SpawnedProcess {
    const [cmd, ...args] = this.#argv;
    if (!cmd) throw new Error("Cannot spawn an empty command.");
    // Under a deep dry run, echo the command and hand back a no-op stub instead
    // of starting a real long-lived process.
    const echo = ambientEcho();
    if (echo !== undefined) {
      echo(this.commandLine);
      return new SpawnedProcess(undefined, this.commandLine);
    }
    // Inherited unless a concurrent target's buffer is in effect, so a lone
    // service keeps the terminal (and its colours) as it always has.
    const sink = scopedOutput();
    const stdio = sink === undefined ? "inherit" : "piped";
    const child = spawnProcess(cmd, {
      args,
      cwd: this.#cwd,
      env: this.#env,
      stdin: inheritedStdin(sink),
      stdout: stdio,
      stderr: stdio,
      // Stopping the service stops what it started.
      tree: true,
      signal: this.#signal ?? ambientSignal(),
    });
    if (sink !== undefined) {
      // Nothing is kept (a cap of 0): the pump only forwards. If the sink
      // fails (a closed terminal), cancel the stream so the service gets a
      // broken pipe, as it would writing to that terminal, rather than blocking
      // on a pipe nobody reads.
      for (
        const [stream, writer] of [
          [child.stdout, sink.stdout],
          [child.stderr, sink.stderr],
        ] as const
      ) {
        void captureStream(stream, writer, 0).catch(() =>
          stream.cancel().catch(() => {})
        );
      }
    }
    return new SpawnedProcess(child, this.commandLine);
  }
}

/**
 * Tokenise a tagged-template invocation into an argv array.
 *
 * Literal whitespace separates arguments; interpolated values are appended as
 * atomic tokens (so `--flag=${x}` and `pre${x}` work), and arrays expand to one
 * argument per element. Interpolated values are never re-split on whitespace,
 * which is what keeps command construction injection-free.
 */
export function tokenize(
  strings: ReadonlyArray<string>,
  values: ReadonlyArray<Interpolatable>,
): string[] {
  const tokens: string[] = [];
  let current = "";
  let hasCurrent = false;

  const append = (s: string) => {
    current += s;
    hasCurrent = true;
  };
  const flush = () => {
    if (hasCurrent) {
      tokens.push(current);
      current = "";
      hasCurrent = false;
    }
  };

  for (let i = 0; i < strings.length; i++) {
    let buf = "";
    for (const ch of strings[i]) {
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        if (buf) {
          append(buf);
          buf = "";
        }
        flush();
      } else {
        buf += ch;
      }
    }
    if (buf) append(buf);

    if (i < values.length) {
      const v = values[i];
      const arr = Array.isArray(v) ? v : [v];
      for (let j = 0; j < arr.length; j++) {
        if (j > 0) flush();
        append(String(arr[j]));
      }
    }
  }
  flush();
  return tokens;
}

/**
 * Run an external command, ergonomically.
 *
 * @example `await $\`deno test -A\``
 */
export function $(
  strings: TemplateStringsArray,
  ...values: Interpolatable[]
): Command {
  return new Command(tokenize(strings, values));
}
