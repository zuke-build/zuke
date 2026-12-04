// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Foundations for typed tool wrappers (settings-lambda task functions).
 *
 * A tool package (e.g. `@zuke/deno`, `@zuke/npm`) defines one settings class
 * per subcommand by extending {@link ToolSettings}: `buildArgs()` assembles
 * the subcommand argv purely (no I/O), while the base contributes the common
 * fluent chainers (`env`, `cwd`, `noThrow`, `quiet`, `toolPath`, `args`) and
 * the execution logic, which reuses {@link Command} so argv stays an array
 * end-to-end — there is no shell string and no injection surface.
 *
 * ```ts
 * class MyToolSettings extends ToolSettings {
 *   protected defaultTool() { return "mytool"; }
 *   protected buildArgs() { return ["build", "--fast"]; }
 * }
 * await runSettings(new MyToolSettings(), (s) => s.cwd("app"));
 * ```
 *
 * @module
 */

import process from "node:process";
import { isFileSync, statSync } from "./fs.ts";
import { Command, CommandError, type CommandOutput } from "./shell.ts";
import { checkMaxCapturedBytes } from "./capture.ts";
import type { WriteSettings } from "./file_settings.ts";
import { ambientRedactor } from "./ambient_redactor.ts";
import { type AbsolutePath, absolutePath, type PathLike } from "./path.ts";
import { secretsInOutput } from "./secret_output.ts";
import { SecretOutputSettings } from "./secret_output_settings.ts";
import { isNotFound } from "./internal.ts";
import { type HostOs, hostOs } from "./host.ts";

export type { PathLike };
export { SecretOutputSettings };

/**
 * How {@link ToolSettings.run} locates a wrapper's binary when no explicit
 * {@link ToolSettings.toolPath} is set:
 *
 * - `"path"` — spawn the bare tool name and let the OS resolve it on `PATH`
 *   (the default, matching a native/global install);
 * - `"node_modules"` — npx-style: walk up from the working directory looking
 *   for `node_modules/.bin/<tool>`, falling back to `PATH` on a miss (so a
 *   package hoisted to a monorepo root runs with no `.toolPath()`).
 */
export type ToolResolution = "node_modules" | "path";

/** Process-lifetime memo of `node_modules/.bin` lookups, keyed by os+tool+cwd. */
const NODE_BIN_MEMO = new Map<string, NodeBinLookup>();

/** The outcome of a `node_modules/.bin` walk. */
interface NodeBinLookup {
  /** The resolved absolute shim path, or `null` when none was found. */
  bin: string | null;
  /** Whether any `node_modules` directory was seen during the walk. */
  sawNodeModules: boolean;
}

/** The ambient `ZUKE_TOOL_RESOLUTION` override, or `null` when unset/invalid. */
function envResolution(): ToolResolution | null {
  let value: string | undefined;
  try {
    value = process.env.ZUKE_TOOL_RESOLUTION;
  } catch {
    return null; // no --allow-env: behave as if unset
  }
  return value === "node_modules" || value === "path" ? value : null;
}

/**
 * Search `node_modules/.bin` for `tool`, walking up from `cwd` to the
 * filesystem root. On Windows the `.cmd`/`.bat` shim variants are matched too;
 * they are spawned directly, since `Deno.Command` launches a batch shim through
 * the command processor with quoting hardened for it. The result is memoized
 * for the process, keyed by os+tool+cwd.
 */
function findNodeModulesBin(
  tool: string,
  cwd: string,
  os: HostOs,
): NodeBinLookup {
  const key = `${os}\0${tool}\0${cwd}`;
  const cached = NODE_BIN_MEMO.get(key);
  if (cached !== undefined) return cached;
  // On Windows only the batch shims can be spawned (via `cmd /c`); the bare
  // shim (no extension) is a POSIX shell script and the `.ps1` needs PowerShell,
  // so resolving to either would return a path Windows cannot launch — skip
  // them and let the PATH fallback handle those (rare) cases.
  const names = os === "windows" ? [`${tool}.cmd`, `${tool}.bat`] : [tool];
  let dir = /^(\/|[A-Za-z]:)/.test(cwd)
    ? absolutePath(cwd)
    : absolutePath(process.cwd(), cwd);
  let sawNodeModules = false;
  while (true) {
    const binDir = dir("node_modules", ".bin");
    if (existsDir(dir("node_modules").path)) sawNodeModules = true;
    for (const name of names) {
      const candidate = binDir(name);
      if (isFileSync(candidate.path)) {
        return remember(key, { bin: candidate.path, sawNodeModules: true });
      }
    }
    if (dir.isRoot) break;
    dir = dir.parent();
  }
  return remember(key, { bin: null, sawNodeModules });
}

/** Whether `path` names an existing directory. */
function existsDir(path: string): boolean {
  try {
    return statSync(path).isDirectory;
  } catch {
    return false;
  }
}

/** Store `lookup` under `key` and return it. */
function remember(key: string, lookup: NodeBinLookup): NodeBinLookup {
  NODE_BIN_MEMO.set(key, lookup);
  return lookup;
}

/** Raised when a tool's binary cannot be found on the system. */
export class ToolNotFoundError extends Error {
  /** The error name. */
  override name = "ToolNotFoundError";
  /** The binary that could not be resolved. */
  readonly tool: string;
  /** Build the error naming the tool binary that could not be found. */
  constructor(
    tool: string,
    /**
     * Whether a `node_modules` directory was seen during resolution but lacked
     * the binary — when `true`, the message suggests `npm ci` / `toolchain()`.
     */
    sawNodeModules = false,
  ) {
    super(
      `Tool not found: "${tool}". Install it and make sure it is on PATH, ` +
        `or point at the binary explicitly with .toolPath(...).` +
        (sawNodeModules
          ? ` A node_modules directory was found but did not contain ` +
            `"${tool}" — run \`npm ci\`, or provision it via toolchain().`
          : ""),
    );
    this.tool = tool;
  }
}

/**
 * On Windows, wrap an argv in a `cmd /c` invocation so `.cmd`/`.bat` shims
 * (such as npm's) become spawnable; returns `null` on other platforms.
 *
 * @deprecated Unsafe, and no longer used. The wrapped argv is handed to
 * `cmd.exe` as one command line quoted by C-runtime rules, which quote on
 * spaces but not on the metacharacters cmd.exe acts on, so an operand
 * containing `&`, `|` or `^` and no space is re-parsed as further commands.
 * Nothing needs the wrapper: `Deno.Command` spawns a `.cmd`/`.bat` directly,
 * escaping for the command processor as it does. Scheduled for removal in the
 * next major.
 */
export function shimFallbackArgv(
  argv: ReadonlyArray<string>,
  os: HostOs,
): string[] | null {
  return os === "windows" ? ["cmd", "/c", ...argv] : null;
}

/**
 * On Windows, wrap a resolved `.cmd`/`.bat` shim in `cmd /c`. Returns `argv`
 * unchanged on other platforms or when the binary is not a batch shim.
 *
 * @deprecated Unsafe, and no longer used. Its premise — that `Deno.Command`
 * cannot launch a batch shim — does not hold: Deno spawns one through the
 * command processor itself, quoting each argument for it. Wrapping instead
 * makes `cmd.exe` the direct child, whose command line is quoted by C-runtime
 * rules that leave `&`, `|` and `^` bare, so a caller operand carrying one is
 * re-parsed as a command. Scheduled for removal in the next major.
 */
export function windowsCmdShim(
  argv: ReadonlyArray<string>,
  os: HostOs,
): string[] {
  const first = argv[0];
  return os === "windows" && first !== undefined && /\.(cmd|bat)$/i.test(first)
    ? ["cmd", "/c", ...argv]
    : [...argv];
}

/** A lambda that configures a settings instance and returns it. */
export type Configure<S> = (settings: S) => S;

/**
 * Abstract fluent base for tool settings. Subclasses provide the binary
 * ({@link defaultTool}) and the pure subcommand argv ({@link buildArgs});
 * the base provides the shared chainers and {@link run}.
 */
export abstract class ToolSettings {
  /**
   * The platform identifier used when resolving a tool from `node_modules`,
   * which on Windows means looking for the `.cmd` shim rather than the bare
   * name.
   *
   * In production this is always the running host's. It is exposed as a public
   * field — rather than read inline — so that tests can
   * pin a specific platform without spawning a subprocess or touching the
   * environment:
   *
   * ```ts
   * const s = new MyToolSettings();
   * s.os_ = "windows"; // resolve as Windows would, on any host
   * ```
   *
   * The trailing underscore signals an internal test seam: do not rely on this
   * field in production code.
   */
  os_: HostOs = hostOs();

  /**
   * Register `value` with the run's redactor, so every rendered form of this
   * command masks it.
   *
   * For the credential a tool will only take as an argument. Prefer
   * {@link "./shell.ts".Command.stdin} wherever the tool offers a stdin form:
   * this masks the *rendering*, not the argv, so the value is still visible in
   * the process table to anyone on the same host. It is what to reach for when
   * there is no better option, not instead of the better option.
   *
   * Protected because it is for a wrapper to call while building its own
   * settings — the wrapper is what knows which of its fields is a credential.
   * A build marks its own values by declaring them with
   * {@link "./params.ts".parameter} and `.secret()`, which is the same redactor.
   * Under GitHub Actions, on the real console, registering a value also prints
   * `::add-mask::` for it, as a `.secret()` parameter's value is, so the runner
   * masks it in a later command's own output as well.
   *
   * Does nothing outside a run, where there is no redactor to register with —
   * a wrapper used standalone in a script still works, it simply has nothing
   * masking its output.
   */
  protected markSecret(value: string): void {
    ambientRedactor()?.add(value);
  }

  /**
   * Register the secrets in what a credential-bearing command printed, so the
   * build cannot print them back. Call it from {@link onOutput}, which sees the
   * output of every run — a failed one too:
   *
   * ```ts
   * protected override onOutput(output: CommandOutput): void {
   *   this.markSecretsInOutput(output.stdout, (s) =>
   *     s.keys("SecretString").queried(this.queried));
   * }
   * ```
   *
   * The lambda describes the output ({@link SecretOutputSettings}): the field
   * the secret comes back under, and whether the caller reshaped the answer
   * with a query. What is registered errs towards masking without masking
   * ordinary words, by what makes each value a secret:
   *
   * - **the answer** — output that is not JSON, a JSON string, a number as
   *   written; after a query, or with no expected key present, the document
   *   whole and its only string — whatever its length;
   * - **a keyed value** — under an expected key or a credential name
   *   (`password`, `clientSecret`, `accountKey`, `connectionString`, `auth`,
   *   …) anywhere in the document, or any scalar of a document with none of
   *   the expected keys (the secret moved, so `id` or `type` may hold it) —
   *   from three characters, never a word such as `true` or `enabled`;
   * - **a derived value** — any other scalar of a queried document that still
   *   has an expected key — from eight characters, never under ordinary
   *   vocabulary such as `region`, `type`, an id, a date or an `error`, and at
   *   most 2000 per output.
   *
   * Each secret's parts are registered too: the leaves of a secret that is
   * itself JSON, the credential pairs of a connection string, query string,
   * dotenv, YAML or XML file, the password of a `scheme://user:pass@host` URL,
   * and the decoded text of a base64 credential. Every value is registered
   * trimmed as well, and in the JSON-escaped spellings the raw output carries.
   *
   * Every value goes through {@link markSecret}, so it shares its scope: the
   * base one does nothing outside a run, and then the output is not even read.
   * Reading the output never throws, whatever it holds, as {@link onOutput}
   * must not.
   */
  protected markSecretsInOutput(
    stdout: string,
    configure?: Configure<SecretOutputSettings>,
  ): void {
    // Outside a run the base markSecret registers nothing, so there is nothing
    // to search for — unless a subclass overrides it to see the values.
    if (
      ambientRedactor() === undefined &&
      this.markSecret === ToolSettings.prototype.markSecret
    ) {
      return;
    }
    const settings = new SecretOutputSettings();
    const described = configure === undefined ? settings : configure(settings);
    for (const secret of secretsInOutput(stdout, described)) {
      this.markSecret(secret);
    }
  }

  #env: Record<string, string> = {};
  #cwd?: string;
  #throwOnError = true;
  #quiet = false;
  #timeoutMs?: number;
  #maxCapturedBytes?: number;
  #toolPath?: string;
  #resolution?: ToolResolution;
  #extraArgs: string[] = [];
  #stdoutFile?: {
    readonly path: PathLike;
    readonly configure?: Configure<WriteSettings>;
  };

  /** The binary to spawn when {@link toolPath} is not set. */
  protected abstract defaultTool(): string;

  /** The subcommand argv. Must be pure — no I/O, no environment reads. */
  protected abstract buildArgs(): string[];

  /**
   * Called by {@link run} with the process's output once it has exited —
   * **before** a non-zero exit becomes a `CommandError`, so a wrapper sees the
   * output of a failed run too. The base does nothing. A wrapper overrides it
   * to read a result its tool prints and report it, e.g. a test runner's
   * pass/fail line into the build summary via `reportSummary`; it must not
   * throw. Not called when the process times out or could not be spawned.
   */
  protected onOutput(_output: CommandOutput): void {}

  /**
   * Hook: the text to write to the tool's standard input, or `undefined` to
   * leave it inherited. The base supplies none.
   *
   * The reason it exists is credentials. A secret in argv is readable by every
   * local user through `/proc` or `ps`, and tools that care offer a stdin form
   * instead — `docker login --password-stdin` is the canonical one. Without a
   * hook here a wrapper could not use that form: {@link
   * "./shell.ts".Command.stdin} exists, but {@link run} builds its `Command`
   * privately, so a subclass had no way to reach it and had to put the secret
   * on the command line regardless.
   *
   * Not named after that flag, because it is not docker's alone — other tools
   * read secrets from stdin too, and what this returns is simply what the tool
   * reads.
   *
   * The guarantee {@link "./shell.ts".Command.stdin} makes carries through: the
   * text is not part of the command line, so it reaches neither
   * {@link "./shell.ts".Command.commandLine}, a dry-run echo, nor a
   * {@link CommandError} message. Prefer it over {@link markSecret}, which
   * masks only how the argv is *rendered* and leaves the value in the process
   * table.
   */
  protected stdinInput(): string | undefined {
    return undefined;
  }

  /**
   * The wrapper's default binary-resolution strategy. The base returns
   * `"path"` (bare name on `PATH`); a JS-ecosystem wrapper whose binary is
   * almost always installed under `node_modules` overrides this to
   * `"node_modules"`. A per-call {@link fromNodeModules}/{@link fromPath} and
   * the ambient `ZUKE_TOOL_RESOLUTION` both take precedence over this default.
   */
  protected defaultResolution(): ToolResolution {
    return "path";
  }

  /** Merge additional environment variables for the process. */
  env(record: Record<string, string>): this {
    this.#env = { ...this.#env, ...record };
    return this;
  }

  /** Set the working directory for the process. */
  cwd(path: PathLike): this {
    this.#cwd = String(path);
    return this;
  }

  /** Do not throw on a non-zero exit; inspect `code` on the output instead. */
  noThrow(): this {
    this.#throwOnError = false;
    return this;
  }

  /**
   * Whether a failure should throw — the default, or `false` after
   * {@link noThrow}. A task that layers its own validation on top of the
   * subprocess (e.g. a coverage-threshold gate) reads this to decide whether a
   * gate failure throws or is merely reported.
   */
  get throwsOnError(): boolean {
    return this.#throwOnError;
  }

  /** Suppress live stdout/stderr streaming to the terminal. */
  quiet(): this {
    this.#quiet = true;
    return this;
  }

  /**
   * Kill the tool if it runs longer than `ms` milliseconds, raising a
   * `CommandTimeoutError`. Fires even under {@link noThrow}.
   */
  killAfter(ms: number): this {
    this.#timeoutMs = ms;
    return this;
  }

  /**
   * Cap how much of **each** captured stream the run keeps in memory, in bytes
   * (default 8 MiB). Once the cap is reached the oldest bytes are dropped,
   * `CommandOutput.truncated` is set, and `CommandOutput.text` prefixes a
   * notice. Raise it for a tool whose whole output must be parsed — a coverage
   * report, a `--json` dump — and lower it to bound a chatty one. Live
   * streaming to the terminal is never capped.
   *
   * @throws {RangeError} If `bytes` is not a positive whole number.
   */
  maxCapturedBytes(bytes: number): this {
    checkMaxCapturedBytes(bytes);
    this.#maxCapturedBytes = bytes;
    return this;
  }

  /**
   * Write the tool's stdout to the file at `path`, as the shell's `tool >
   * path` does: byte for byte, neither echoed nor captured, so the output's
   * `stdout` is empty. `(s) => s.append()` adds to the file, as `>>` does. The
   * file is opened before the tool starts; a relative `path` resolves against
   * the build's working directory, not {@link cwd}. See
   * {@link "./shell.ts".Command.stdoutToFile}.
   *
   * ```ts
   * await CmdTasks.exec("marked-man", (s) =>
   *   s.args("man/marked.1.md").stdoutToFile("man/marked.1"));
   * ```
   */
  stdoutToFile(path: PathLike, configure?: Configure<WriteSettings>): this {
    this.#stdoutFile = { path, configure };
    return this;
  }

  /** Override the binary to run (e.g. an absolute path to the tool). */
  toolPath(path: PathLike): this {
    this.#toolPath = String(path);
    return this;
  }

  /**
   * Resolve the binary npx-style: walk up from the working directory looking
   * for `node_modules/.bin/<tool>`, falling back to `PATH` on a miss. Overrides
   * both the wrapper default and the ambient `ZUKE_TOOL_RESOLUTION`. Has no
   * effect once {@link toolPath} is set (an explicit path always wins).
   */
  fromNodeModules(): this {
    this.#resolution = "node_modules";
    return this;
  }

  /** Resolve the binary from `PATH` only, ignoring any `node_modules/.bin`. */
  fromPath(): this {
    this.#resolution = "path";
    return this;
  }

  /** Escape hatch: append raw arguments after all typed options. */
  args(...extra: Array<string | number | AbsolutePath>): this {
    this.#extraArgs.push(...extra.map(String));
    return this;
  }

  /** The full argv (binary first). Pure — useful for tests and diagnostics. */
  argv(): string[] {
    return [
      this.#toolPath ?? this.defaultTool(),
      ...this.buildArgs(),
      ...this.#extraArgs,
    ];
  }

  /** The effective resolution: per-call override, else ambient, else default. */
  #effectiveResolution(): ToolResolution {
    return this.#resolution ?? envResolution() ?? this.defaultResolution();
  }

  /**
   * The argv {@link run} will actually spawn — like {@link argv}, but with the
   * `node_modules/.bin` resolution applied (so it performs I/O). Useful for
   * tests and diagnostics: it reveals whether a wrapper resolved to a local
   * shim or fell back to the bare name on `PATH`.
   */
  resolvedArgv(): string[] {
    return this.#resolveBinary().argv;
  }

  /**
   * The argv to spawn, plus whether a `node_modules` directory was seen. When
   * no explicit {@link toolPath} is set and resolution is `"node_modules"`,
   * argv[0] is rewritten to the resolved `node_modules/.bin` shim (or left as
   * the bare name to fall back to `PATH`).
   */
  #resolveBinary(): { argv: string[]; sawNodeModules: boolean } {
    const base = this.argv();
    if (this.#toolPath !== undefined || base[0] === undefined) {
      return { argv: base, sawNodeModules: false };
    }
    if (this.#effectiveResolution() !== "node_modules") {
      return { argv: base, sawNodeModules: false };
    }
    const cwd = this.#cwd ?? process.cwd();
    const { bin, sawNodeModules } = findNodeModulesBin(
      this.defaultTool(),
      cwd,
      this.os_,
    );
    const argv = bin === null ? base : [bin, ...base.slice(1)];
    return { argv, sawNodeModules };
  }

  #command(argv: string[]): Command {
    // Never let the command throw on exit: the exit code is judged in
    // #execute, after onOutput has seen the output, so a wrapper can read a
    // failed run's result before the failure propagates.
    const command = new Command(argv).env(this.#env).noThrow();
    if (this.#cwd !== undefined) command.cwd(this.#cwd);
    if (this.#quiet) command.quiet();
    if (this.#timeoutMs !== undefined) command.killAfter(this.#timeoutMs);
    if (this.#maxCapturedBytes !== undefined) {
      command.maxCapturedBytes(this.#maxCapturedBytes);
    }
    const input = this.stdinInput();
    if (input !== undefined) command.stdin(input);
    if (this.#stdoutFile !== undefined) {
      command.stdoutToFile(this.#stdoutFile.path, this.#stdoutFile.configure);
    }
    return command;
  }

  /** Spawn `argv`, hand the output to {@link onOutput}, then judge the exit. */
  async #execute(argv: string[]): Promise<CommandOutput> {
    const command = this.#command(argv);
    const output = await command;
    this.onOutput(output);
    if (output.code !== 0 && this.#throwOnError) {
      throw new CommandError(command.commandLine, output.code, output.stderr);
    }
    return output;
  }

  /**
   * Run the configured tool, raising a {@link ToolNotFoundError} naming it when
   * the binary is missing.
   *
   * The argv is spawned as it was resolved, on every platform. Windows batch
   * shims used to be wrapped in `cmd /c` here, which silently gave up the
   * argv-boundary guarantee every wrapper relies on: `Deno.Command` hands
   * `cmd.exe` a single command line built with C-runtime quoting, which quotes
   * on spaces but not on `&`, `|` or `^`, so cmd.exe re-parsed an operand like
   * `A=1&whoami` as a second command. Spawning the shim itself instead keeps
   * that decision where it belongs: Deno resolves a bare name through `PATHEXT`
   * and launches a `.cmd`/`.bat` through the command processor with quoting
   * hardened for it, so the operand stays one argument.
   */
  async run(): Promise<CommandOutput> {
    const { argv, sawNodeModules } = this.#resolveBinary();
    const tool = argv[0] ?? "";
    try {
      return await this.#execute(argv);
    } catch (error) {
      if (isNotFound(error)) {
        throw new ToolNotFoundError(tool, sawNodeModules);
      }
      throw error;
    }
  }
}

/**
 * Construct-configure-run: the shared shape of every task function.
 *
 * ```ts
 * export const MyTasks = {
 *   build: (configure?: Configure<MyBuildSettings>) =>
 *     runSettings(new MyBuildSettings(), configure),
 * };
 * ```
 */
export function runSettings<S extends ToolSettings>(
  settings: S,
  configure?: Configure<S>,
): Promise<CommandOutput> {
  return (configure ? configure(settings) : settings).run();
}

/** Prefix a flag name with `--` unless it already starts with a dash. */
function dashed(name: string): string {
  return name.startsWith("-") ? name : `--${name}`;
}

/**
 * Fluent settings for a {@link defineTool} tool: build the argv with
 * {@link DynamicToolSettings.arg}/{@link DynamicToolSettings.flag}/{@link
 * DynamicToolSettings.option} (in call order), plus all the shared chainers
 * (`cwd`, `env`, `noThrow`, `quiet`, `toolPath`, `args`).
 */
export class DynamicToolSettings extends ToolSettings {
  readonly #tool: string;
  readonly #argv: string[];

  /** Build settings for `tool`, seeded with any `initial` subcommand tokens. */
  constructor(tool: string, initial: string[] = []) {
    super();
    this.#tool = tool;
    this.#argv = [...initial];
  }

  /** The configured tool binary. */
  protected override defaultTool(): string {
    return this.#tool;
  }

  /** Append raw positional/argument tokens. */
  arg(...values: Array<string | number>): this {
    this.#argv.push(...values.map(String));
    return this;
  }

  /** Append a boolean flag, e.g. `flag("verbose")` → `--verbose` (or `-v`). */
  flag(name: string): this {
    this.#argv.push(dashed(name));
    return this;
  }

  /** Append a flag and its value as two tokens, e.g. `--output dist`. */
  option(name: string, value: string | number): this {
    this.#argv.push(dashed(name), String(value));
    return this;
  }

  /** The argv assembled from the `arg`/`flag`/`option` calls, in order. */
  protected override buildArgs(): string[] {
    return [...this.#argv];
  }
}

/**
 * Base for a wrapper over a CLI organised into **subcommand groups** — a command
 * path built with {@link command} plus repeatable `--flag [value]` options built
 * with {@link flag}. The agent and cloud wrappers (`gh`, `gcloud`, `claude`,
 * `gemini`, `codex`) share this shape; each sets its binary via
 * {@link ToolSettings.defaultTool} and, when needed, a fixed prefix via
 * {@link leadingTokens} or between-command global flags via {@link middleTokens}.
 *
 * The argv is assembled as
 * `[...leadingTokens(), ...command, ...middleTokens(), ...flags]`, keeping every
 * token a discrete argv entry so command construction stays injection-free.
 */
export abstract class SubcommandSettings extends ToolSettings {
  readonly #command: string[] = [];
  readonly #flags: string[] = [];

  /** Append command-path tokens — the group, verb, and operands — in order. */
  command(...parts: Array<string | number>): this {
    this.#command.push(...parts.map(String));
    return this;
  }

  /**
   * Add an arbitrary flag. With a value it renders `--name value`; without one
   * the bare `--name`. Repeatable.
   */
  flag(name: string, value?: string | number): this {
    this.#flags.push(`--${name}`);
    if (value !== undefined) this.#flags.push(String(value));
    return this;
  }

  /**
   * Fixed token(s) placed before the command path (e.g. a subcommand-group
   * name). Empty by default; override to prepend a constant prefix.
   */
  protected leadingTokens(): string[] {
    return [];
  }

  /**
   * Token(s) placed between the command path and the trailing flags (e.g. a
   * wrapper's common global flags). Empty by default; override to insert them.
   */
  protected middleTokens(): string[] {
    return [];
  }

  /** Assemble the argv: leading tokens, command path, middle tokens, then flags. */
  protected override buildArgs(): string[] {
    return [
      ...this.leadingTokens(),
      ...this.#command,
      ...this.middleTokens(),
      ...this.#flags,
    ];
  }
}

/** A ready-to-run task for a {@link defineTool} tool. */
export type ToolTask = (
  configure?: Configure<DynamicToolSettings>,
) => Promise<CommandOutput>;

/** Options for {@link defineTool}. */
export interface DefineToolOptions {
  /** Leading subcommand token(s) prepended to every invocation. */
  subcommand?: string | string[];
}

/**
 * Define a fluent task for a CLI that has no dedicated `@zuke` wrapper. Returns
 * a task that runs the tool, configured through a {@link DynamicToolSettings}
 * lambda — the same settings-lambda style as the built-in wrappers, with
 * `arg`/`flag`/`option` for argv and the shared `cwd`/`env`/`noThrow`/… chainers.
 *
 * ```ts
 * import { defineTool } from "@zuke/core/tooling";
 *
 * const terraform = defineTool("terraform");
 * await terraform((s) => s.arg("plan").option("out", "plan.tfplan"));
 * // → terraform plan --out plan.tfplan
 *
 * const helmUpgrade = defineTool("helm", { subcommand: "upgrade" });
 * await helmUpgrade((s) => s.arg("api", "./chart").flag("install"));
 * // → helm upgrade api ./chart --install
 * ```
 */
export function defineTool(
  tool: string,
  options: DefineToolOptions = {},
): ToolTask {
  const sub = options.subcommand;
  const initial = sub === undefined ? [] : Array.isArray(sub) ? sub : [sub];
  return (configure?: Configure<DynamicToolSettings>) =>
    runSettings(new DynamicToolSettings(tool, initial), configure);
}
