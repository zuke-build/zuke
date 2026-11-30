// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The worker host: spawns the SDK worker, accepts its one loopback connection,
 * and serves the calls a target body makes while the engine runs the graph.
 *
 * Every `exec` a body asks for runs inside that body's own async context, so
 * the executor's ambient dry-run echo, cancel signal and redactor apply to it
 * exactly as they apply to a `$` call in a TypeScript build.
 *
 * A worker that dies mid-run fails whatever it was asked at the time with its
 * exit code; the next request spawns a replacement, which must describe the
 * same build, is configured as the first was, and serves everything from
 * then on, the compensations the run still owes included.
 *
 * @module
 */

import { AsyncLocalStorage } from "node:async_hooks";
import {
  type ChildProcess,
  NetTasks,
  ProcessTasks,
  redactLine,
  type TargetContext,
  type TargetStateHandle,
} from "@zuke/core";
import { Command } from "@zuke/core/shell";
import { ToolSettings } from "@zuke/core/tooling";
import { MAX_LINE, Peer, RpcFailure } from "./peer.ts";
import {
  CANCELLED,
  type ConfigureParams,
  type ExecRequest,
  type Hello,
  type HookName,
  INVALID_PARAMS,
  type LateSettings,
  type Manifest,
  type ManifestTarget,
  parseBooleanAnswer,
  parseCacheKey,
  parseExec,
  parseHandle,
  parseHello,
  parseLog,
  parseManifest,
  parseOutcome,
  parseSecret,
  parseSettings,
  parseStateRead,
  parseStateWrite,
  parseSummary,
  parseTargeted,
  parseToolCall,
  PROTOCOL_VERSION,
  type ToolCall,
} from "./protocol.ts";
import {
  callTool,
  importTool,
  type SpawnBase,
  type ToolResolver,
} from "./tools.ts";

/** How the host starts its worker. */
export interface WorkerOptions {
  /** The worker's argv, from `zuke.json`'s `sdk.command`. */
  readonly command: readonly string[];
  /** The directory to start the worker in. */
  readonly cwd: string;
  /** How long to wait for the worker's `hello` before giving up. */
  readonly connectTimeoutMs?: number;
  /** How long a cancelled body may take to settle before the worker is killed. */
  readonly graceMs?: number;
  /**
   * Spawn and describe the next worker as soon as a run ends, so the next run
   * of a long-lived host (the MCP server, which runs build after build in one
   * process) finds one up instead of paying the spawn inside its request. Off
   * by default: a one-shot run has no next run. A pre-warm that fails is
   * dropped, and the next run spawns its own worker and meets the error.
   */
  readonly prewarm?: boolean;
  /**
   * How a `tool.call` finds the wrapper release it names: a dynamic import of
   * `jsr:@zuke/<package>@<version>` by default, which the workspace resolves
   * locally for a member's own version. A test hands in a module of its own.
   */
  readonly tools?: ToolResolver;
  /**
   * The executable to start for the first word of {@link command}, asked
   * before each spawn: the `zuke` binary finds (or installs) the `uv` a Python
   * build runs this way. The word itself is started when omitted.
   */
  readonly resolveProgram?: (program: string) => Promise<string>;
}

/**
 * The variables the engine sets for the worker alone. The worker's environment
 * is the base of every spawn, so they are taken back out of it: a command a
 * body runs is not the engine's worker, and must not hold the run's token.
 */
const ENGINE_VARIABLES = [
  "ZUKE_ENGINE_ADDR",
  "ZUKE_ENGINE_TOKEN",
  "ZUKE_PROTOCOL",
];

/**
 * What a worker request is served with: the body's context while a body
 * runs, or only a cancel signal during a service phase, which has no body.
 */
interface Scope {
  readonly signal: AbortSignal;
  readonly ctx?: TargetContext;
}

/** One request waiting to be served inside its target's scope. */
interface Call {
  readonly run: (scope: Scope) => Promise<unknown>;
  readonly settle: (run: () => Promise<unknown>) => void;
}

/** The body context of `scope`, refused by name during a service phase. */
function bodyOf(scope: Scope, method: string): TargetContext {
  if (scope.ctx === undefined) {
    throw new RpcFailure(-32000, `${method}: a service phase has no body`);
  }
  return scope.ctx;
}

/**
 * The one public way to register a secret with the run's ambient redactor is
 * what a tool wrapper does from its settings; this is a settings class that
 * runs no tool and only registers.
 */
class SecretRegistrar extends ToolSettings {
  protected defaultTool(): string {
    return "zuke";
  }

  protected buildArgs(): string[] {
    return [];
  }

  /** Redact `value` from everything the run prints or records from now on. */
  register(value: string): void {
    this.markSecret(value);
  }
}

function stateOf(
  ctx: TargetContext,
  of: string | undefined,
): TargetStateHandle {
  return of === undefined ? ctx.state : ctx.stateOf(of);
}

/** The run plan as JSON: the planned targets and each one's dependencies. */
function planOf(ctx: TargetContext): unknown {
  const plan = ctx.plan();
  return {
    targets: plan.targets,
    dependencies: Object.fromEntries(
      plan.targets.map((t) => [t, plan.dependenciesOf(t)]),
    ),
  };
}

/** A queue the socket pushes into and a target body drains. */
class Channel {
  #items: Call[] = [];
  #wake: (() => void) | undefined;
  #closed = false;

  push(item: Call): void {
    this.#items.push(item);
    this.#wake?.();
  }

  close(): void {
    this.#closed = true;
    this.#wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Call> {
    while (true) {
      const next = this.#items.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.#closed) return;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
      this.#wake = undefined;
    }
  }
}

function forwardLines(
  stream: ReadableStream<Uint8Array>,
  write: (line: string) => void,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffered = "";
  return stream.pipeTo(
    new WritableStream({
      write(chunk) {
        buffered += decoder.decode(chunk, { stream: true });
        const lines = buffered.split("\n");
        buffered = lines.pop() ?? "";
        for (const line of lines) write(line);
        // A print with no newline in sight is still output: pass it on in
        // bounded pieces rather than hold it whole.
        if (buffered.length > MAX_LINE) {
          write(buffered);
          buffered = "";
        }
      },
      close() {
        if (buffered !== "") write(buffered);
      },
    }),
  );
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function after(ms: number): Promise<false> {
  return new Promise((resolve) => setTimeout(() => resolve(false), ms));
}

function signal(child: ChildProcess, name: "SIGTERM" | "SIGKILL"): void {
  try {
    child.kill(name);
  } catch {
    // Already exited: nothing left to signal.
  }
}

/**
 * Stop the worker and wait for it, bounded: SIGTERM, then SIGKILL after the
 * grace period, so a worker that ignores the first never stalls the caller.
 */
async function stopChild(
  child: ChildProcess,
  graceMs: number,
): Promise<void> {
  const exited = child.status.then(() => true);
  signal(child, "SIGTERM");
  if (!(await Promise.race([exited, after(graceMs)]))) signal(child, "SIGKILL");
  await exited;
}

/**
 * Where a worker's own stdout and stderr go: the engine's stderr, through the
 * redactor of the run that last configured the worker.
 *
 * The lines are read outside any run's async context, so the ambient redactor
 * a body's calls see is not in scope here; {@link WorkerOutput.adopt} captures
 * the run's context when it configures the worker, and every line is redacted
 * inside it. That redactor is the run's own, so a value registered later with
 * `secret.register` is masked from then on too.
 */
class WorkerOutput {
  #inRun: <R>(fn: () => R) => R = (fn) => fn();

  /** Redact from now on with the redactor of the caller's run. */
  adopt(): void {
    this.#inRun = AsyncLocalStorage.snapshot();
  }

  /** Print one line of the worker's output, redacted. */
  write(line: string): void {
    console.error(`worker: ${this.#inRun(() => redactLine(line))}`);
  }
}

/** One spawned worker: its process, connection and greeting. */
interface Worker {
  readonly child: ChildProcess;
  readonly peer: Peer;
  readonly hello: Hello;
  readonly background: Promise<unknown>;
  /** The exit code, once the process has ended. */
  readonly exited: Promise<number>;
}

/**
 * Listen on loopback, spawn the worker with the address and a fresh token in
 * its environment, and wait for its `hello`. The listener accepts exactly one
 * connection and closes.
 */
async function spawn(
  options: WorkerOptions,
  output: WorkerOutput,
): Promise<Worker> {
  const [word, ...args] = options.command;
  if (word === undefined) {
    throw new Error("zuke: sdk.command in zuke.json must not be empty");
  }
  // Resolved before listening, so a program that cannot be had leaks nothing.
  const program = options.resolveProgram === undefined
    ? word
    : await options.resolveProgram(word);
  const listener = await NetTasks.listen((s) => s.hostname("127.0.0.1"));
  const token = crypto.randomUUID();
  let child: ChildProcess;
  try {
    child = ProcessTasks.spawn(program, (s) =>
      s.args(...args)
        .cwd(options.cwd)
        .env("ZUKE_ENGINE_ADDR", `127.0.0.1:${listener.port}`)
        .env("ZUKE_ENGINE_TOKEN", token)
        .env("ZUKE_PROTOCOL", String(PROTOCOL_VERSION))
        .stdin("null")
        .stdout("piped")
        .stderr("piped"));
  } catch (error) {
    // A program that cannot start throws here, before the try below: the
    // listener would otherwise keep the event loop alive.
    listener.close();
    throw error;
  }
  // The worker's own output is the build's log, never the protocol, and it
  // goes to stderr so `--list --json` on stdout stays machine-readable.
  const write = (line: string) => output.write(line);
  const forwarding = Promise.all([
    forwardLines(child.stdout, write),
    forwardLines(child.stderr, write),
  ]);
  const exited = child.status.then((status) => status.code);
  const timeoutMs = options.connectTimeoutMs ?? 10_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `zuke: the worker (${options.command.join(" ")}) did not ` +
              `connect within ${timeoutMs}ms`,
          ),
        ),
      timeoutMs,
    );
  });
  // A worker that dies before connecting fails the start at once, with its
  // exit code, instead of after the connect timeout.
  const died = exited.then((code) => {
    throw new Error(
      `zuke: the worker (${options.command.join(" ")}) exited with code ` +
        `${code} before connecting`,
    );
  });
  died.catch(() => {}); // Rejects after every normal exit too; raced below.
  let peer: Peer | undefined;
  try {
    const conn = await Promise.race([listener.accept(), timeout, died]);
    listener.close();
    const connected = new Peer(conn);
    peer = connected;
    const hello = new Promise<Hello>((resolve, reject) => {
      connected.on("hello", (params) => {
        try {
          resolve(parseHello(params, token));
          return {};
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
          throw error;
        }
      });
    });
    const serving = connected.serve();
    const greeted = await Promise.race([hello, timeout, died]);
    return {
      child,
      peer: connected,
      hello: greeted,
      background: Promise.all([serving, forwarding]),
      exited,
    };
  } catch (error) {
    if (peer === undefined) listener.close();
    else peer.close();
    await stopChild(child, options.graceMs ?? 5_000);
    await forwarding;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The async context the engine started in, under no run's ambient signal, echo
 * sink or redactor: where a wrapper's module is imported. Deno runs a module's
 * first dynamic import in the importer's `AsyncLocalStorage` context and that
 * context outlives the import, so one made inside a dry-run body would leave
 * every later run in this process, a test file's or an MCP server's, under its
 * echo sink, spawning nothing. Seen in Deno 2.8.
 */
const outsideRuns = AsyncLocalStorage.snapshot();

/** The worker host. Start one with {@link WorkerHost.start}. */
export class WorkerHost {
  readonly #options: WorkerOptions;
  readonly #graceMs: number;
  readonly #channels = new Map<string, Channel>();
  /** Aborted when the host is killed: the signal a service phase's execs get. */
  #aborter = new AbortController();
  readonly #registrar = new SecretRegistrar();
  readonly #output: WorkerOutput;
  #worker: Worker;
  /** The exit code the current worker died with, until it is replaced. */
  #dead: number | undefined;
  /** Why no replacement will be spawned, once one was refused. */
  #fatal: Error | undefined;
  #finished = false;
  /** The worker's calls being served, answered before `run.exit` goes out. */
  #serving = new Set<Promise<unknown>>();
  /** Set by {@link close}: no worker is pre-warmed after it. */
  #closed = false;
  #replacing: Promise<void> | undefined;
  /** The first worker's manifest, as JSON, which every replacement must match. */
  #manifest: string | undefined;
  #configured: ConfigureParams | undefined;

  private constructor(
    options: WorkerOptions,
    output: WorkerOutput,
    worker: Worker,
  ) {
    this.#options = options;
    this.#output = output;
    this.#graceMs = options.graceMs ?? 5_000;
    this.#worker = this.#adopt(worker);
  }

  /** Take `worker` as the current one: serve its calls, watch its exit. */
  #adopt(worker: Worker): Worker {
    this.#install(worker.peer);
    // A replaced worker's streams settle unobserved; never an unhandled
    // rejection.
    worker.background.catch(() => {});
    worker.exited.then((code) => {
      if (this.#worker !== worker || this.#finished) return;
      this.#dead = code;
      worker.peer.close(
        `the worker (${
          this.#options.command.join(" ")
        }) exited with code ${code}`,
      );
    });
    return worker;
  }

  /** Register the handlers for the calls a worker makes. */
  #install(peer: Peer): void {
    const registrar = this.#registrar;
    const serve = <R extends { readonly target: string }>(
      method: string,
      parse: (params: unknown) => R,
      run: (request: R, scope: Scope) => Promise<unknown> | unknown,
    ) =>
      peer.on(method, (params) => {
        const request = parse(params);
        return this.#enqueue(
          request.target,
          async (scope) => await run(request, scope),
        );
      });
    // A call a body makes: refused by name during a service phase.
    const inBody = <R extends { readonly target: string }>(
      method: string,
      parse: (params: unknown) => R,
      run: (request: R, ctx: TargetContext) => Promise<unknown> | unknown,
    ) => serve(method, parse, (r, scope) => run(r, bodyOf(scope, method)));
    serve("exec", parseExec, (r, scope) => this.#exec(r, scope.signal));
    serve(
      "tool.call",
      parseToolCall,
      (r, scope) => this.#tool(r, scope.signal),
    );
    serve("secret.register", parseSecret, (r) => registrar.register(r.value));
    // Served inside the body's async context, so the run's redactor applies.
    serve("log", parseLog, (r) => console.log(redactLine(r.line)));
    inBody(
      "state.get",
      (p) => parseStateRead(p, "state.get"),
      (r, ctx) => stateOf(ctx, r.of).get(),
    );
    inBody(
      "state.set",
      (p) => parseStateWrite(p, "state.set"),
      (r, ctx) => stateOf(ctx, r.of).set(r.patch),
    );
    inBody(
      "state.trySet",
      (p) => parseStateWrite(p, "state.trySet"),
      async (r, ctx) => ({
        recorded: await stateOf(ctx, r.of).trySet(r.patch),
      }),
    );
    inBody("outcome.of", parseOutcome, (r, ctx) => ctx.outcomeOf(r.of) ?? null);
    inBody(
      "outcomes",
      (p) => ({ target: parseTargeted(p, "outcomes") }),
      (_, ctx) => Object.fromEntries(ctx.outcomes()),
    );
    inBody(
      "summary.report",
      parseSummary,
      (r, ctx) => ctx.reportSummary(r.pairs),
    );
    inBody(
      "plan",
      (p) => ({ target: parseTargeted(p, "plan") }),
      (_, ctx) => planOf(ctx),
    );
    inBody(
      "signals",
      (p) => ({ target: parseTargeted(p, "signals") }),
      (_, ctx) => Object.fromEntries(ctx.signals),
    );
  }

  /** The SDK the worker announced itself as. */
  get sdk(): string {
    return this.#worker.hello.sdk;
  }

  /**
   * The live worker's peer: the current one, or, when it died mid-run, a
   * replacement that describes the same build and is configured as the first
   * was. One replacement is spawned at a time, however many calls wait.
   */
  async #live(): Promise<Worker> {
    if (this.#fatal !== undefined) throw this.#fatal;
    // The socket's end is seen before the exit code lands; either means the
    // worker is gone. A pre-warm in flight is awaited like a replacement; one
    // that failed left the finished worker in place, so the loop goes round
    // again and spawns a replacement after it.
    while (this.#dead !== undefined || this.#worker.peer.closed) {
      this.#replacing ??= this.#respawn().finally(() => {
        this.#replacing = undefined;
      });
      await this.#replacing;
    }
    return this.#worker;
  }

  /** Make one request of the live worker, naming its exit if it died on it. */
  async #ask(method: string, params: unknown): Promise<unknown> {
    const worker = await this.#live();
    try {
      return await worker.peer.request(method, params);
    } catch (error) {
      throw await this.#explain(error, worker, method);
    }
  }

  /**
   * The socket's end is seen before the exit code lands, so a request a dying
   * worker leaves unanswered rejects with the connection's end; its exit code
   * is the error the run should carry.
   */
  async #explain(
    error: unknown,
    worker: Worker,
    method: string,
  ): Promise<unknown> {
    if (!(error instanceof RpcFailure) || !worker.peer.closed) return error;
    const code = await Promise.race([worker.exited, after(this.#graceMs)]);
    return code === false ? error : new Error(
      `the worker (${this.#options.command.join(" ")}) exited with code ` +
        `${code} while the engine was waiting on ${method}`,
    );
  }

  async #respawn(): Promise<void> {
    // The worker being replaced may still be running with its socket gone
    // (it closed the connection, or shrugged off kill()'s SIGTERM): stop it,
    // so no worker outlives the run that spawned it.
    await this.#stop(this.#worker);
    const worker = await spawn(this.#options, this.#output);
    try {
      await this.#adoptReplacement(worker);
    } catch (error) {
      // A replacement that cannot take over is the last one tried for the run.
      this.#fatal = error instanceof Error ? error : new Error(String(error));
      throw this.#fatal;
    }
  }

  /**
   * Have `worker` take over and adopt it, or stop it and rethrow: a worker is
   * adopted only once it has taken over, so nothing is ever served by one that
   * is not configured.
   */
  async #adoptReplacement(worker: Worker): Promise<void> {
    try {
      await this.#takeOver(worker);
    } catch (error) {
      await this.#stop(worker);
      throw error;
    }
    this.#dead = undefined;
    this.#finished = false;
    this.#worker = this.#adopt(worker);
  }

  /** Spawn and describe the next worker ahead of the next run ({@link WorkerOptions.prewarm}). */
  async #prewarm(): Promise<void> {
    try {
      await this.#adoptReplacement(await spawn(this.#options, this.#output));
    } catch {
      // The next run spawns its own worker and meets the error itself.
    }
  }

  /** Have `worker` describe the build the first worker did, then configure it as the first was. */
  async #takeOver(worker: Worker): Promise<void> {
    const command = this.#options.command.join(" ");
    let manifest: string;
    try {
      manifest = JSON.stringify(
        parseManifest(await worker.peer.request("build.describe", {})),
      );
    } catch (error) {
      throw new Error(
        `zuke: the replacement worker (${command}) could not describe the ` +
          `build: ${reasonOf(error)}`,
      );
    }
    if (this.#manifest !== undefined && manifest !== this.#manifest) {
      throw new Error(
        `zuke: the replacement worker (${command}) described a different ` +
          `build; a worker spawned again for the same run must describe the ` +
          `build the first one did`,
      );
    }
    if (this.#configured === undefined) return;
    try {
      await worker.peer.request("build.configure", this.#configured);
    } catch (error) {
      throw new Error(
        `zuke: the replacement worker (${command}) refused build.configure: ` +
          reasonOf(error),
      );
    }
  }

  /** Stop `worker` and release it, bounded by the grace period. */
  async #stop(worker: Worker): Promise<void> {
    worker.peer.close();
    await stopChild(worker.child, this.#graceMs);
    await worker.background.catch(() => {});
  }

  /** Spawn the worker and wait for its `hello`. */
  static async start(options: WorkerOptions): Promise<WorkerHost> {
    const output = new WorkerOutput();
    return new WorkerHost(options, output, await spawn(options, output));
  }

  /** Ask the worker to describe its build; a replacement must match it. */
  async describe(): Promise<Manifest> {
    const manifest = parseManifest(
      await this.#ask("build.describe", {}),
    );
    this.#manifest ??= JSON.stringify(manifest);
    return manifest;
  }

  /** Tell the worker the resolved parameters; a replacement gets the same. */
  async configure(params: ConfigureParams): Promise<void> {
    // A worker spawned for this call is configured by the call, not replayed
    // into first: the next run after a finished one starts here.
    await this.#live();
    // Configured inside the run, so the worker's own output is redacted with
    // the run's redactor from here on.
    this.#output.adopt();
    this.#configured = params;
    await this.#ask("build.configure", params);
  }

  /** Call a build hook the manifest flagged and wait for it to settle. */
  async hook(name: HookName, params: unknown): Promise<void> {
    await this.#ask(`build.${name}`, params);
  }

  /** Ask whether the named target's condition holds. */
  async condition(target: string): Promise<boolean> {
    return parseBooleanAnswer(
      "target.condition",
      await this.#ask("target.condition", { target }),
      target,
    );
  }

  /** Ask for the late settings a target declared, once parameters resolved. */
  async settings(target: ManifestTarget): Promise<LateSettings> {
    return parseSettings(
      await this.#ask("target.settings", {
        target: target.name,
      }),
      target,
    );
  }

  /** Ask whether a `resumeWhen` gate's predicate holds now. */
  async waitCheck(target: string): Promise<boolean> {
    return parseBooleanAnswer(
      "wait.check",
      await this.#ask("wait.check", { target }),
      target,
    );
  }

  /** Run one of a target's `validateDuring` checks; rejects with its message. */
  async validate(target: string, check: string): Promise<void> {
    await this.#ask("target.validate", { target, check });
  }

  /** Ask for the named target's extra cache key. */
  async cacheKey(target: string): Promise<string> {
    return parseCacheKey(
      await this.#ask("target.cacheKey", { target }),
      target,
    );
  }

  /**
   * Run one target's body in the worker, serving the calls it makes until it
   * settles. Rejects with the worker's message when the body fails.
   */
  async runTarget(name: string, ctx: TargetContext): Promise<void> {
    let grace: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      void this.#worker.peer.notify("run.cancel", { target: name });
      // A body that ignores the cancel is cut off after the grace period; the
      // closed peer then rejects the request, so the loop cannot hang.
      grace = setTimeout(() => this.kill(), this.#graceMs);
    };
    ctx.signal.addEventListener("abort", onAbort, { once: true });
    try {
      await this.#attend(
        name,
        { signal: ctx.signal, ctx },
        () =>
          this.#ask("target.run", {
            target: name,
            runId: ctx.runId,
            dryRun: ctx.dryRun,
          }),
      );
    } finally {
      clearTimeout(grace);
      ctx.signal.removeEventListener("abort", onAbort);
    }
  }

  /** Start a service in the worker; its start phase may `exec`. */
  async serviceStart(target: string): Promise<string> {
    return parseHandle(
      await this.#phase(
        target,
        () => this.#ask("service.start", { target }),
      ),
      target,
    );
  }

  /** Ask whether a started service is ready. */
  async serviceReady(target: string, handle: string): Promise<boolean> {
    return parseBooleanAnswer(
      "service.ready",
      await this.#phase(
        target,
        () => this.#ask("service.ready", { target, handle }),
      ),
      target,
    );
  }

  /** Stop a started service; its stop phase may `exec`. */
  async serviceStop(target: string, handle: string): Promise<void> {
    await this.#phase(
      target,
      () => this.#ask("service.stop", { target, handle }),
    );
  }

  /** A service phase: served like a body, with no body context. */
  #phase(target: string, request: () => Promise<unknown>): Promise<unknown> {
    return this.#attend(target, { signal: this.#aborter.signal }, request);
  }

  /**
   * Make `request` and, until it settles, serve the calls the worker makes for
   * `name` inside `scope`: each runs here, in this async context, so the
   * ambient dry-run echo, cancel signal and redactor reach it.
   */
  async #attend(
    name: string,
    scope: Scope,
    request: () => Promise<unknown>,
  ): Promise<unknown> {
    const channel = new Channel();
    this.#channels.set(name, channel);
    const finished = request().finally(() => channel.close());
    finished.catch(() => {}); // Observed below; never an unhandled rejection.
    try {
      for await (const call of channel) {
        call.settle(() => call.run(scope));
      }
      return await finished;
    } finally {
      this.#channels.delete(name);
    }
  }

  /**
   * Tell the worker the run is over, or suspended at a gate, wait for it to
   * exit, release everything. The run ends, not the host: the next request
   * (an MCP server runs build after build in one process) spawns a fresh
   * worker, described and configured anew.
   */
  async finish(code: number, suspended = false): Promise<void> {
    this.#finished = true;
    this.#configured = undefined;
    const worker = this.#worker;
    // A call still being served, one the run's cancel cut short say, gets its
    // answer before the worker is told the run is over; the grace bounds it.
    if (this.#serving.size > 0) {
      await Promise.race([
        Promise.allSettled([...this.#serving]),
        after(this.#graceMs),
      ]);
    }
    await worker.peer.notify("run.exit", { code, suspended });
    worker.peer.close();
    const exited = worker.exited.then(() => true);
    if (!(await Promise.race([exited, after(this.#graceMs)]))) {
      await stopChild(worker.child, this.#graceMs);
    }
    await worker.background.catch(() => {});
    if (this.#options.prewarm && !this.#closed) {
      this.#replacing ??= this.#prewarm().finally(() => {
        this.#replacing = undefined;
      });
    }
  }

  /**
   * End the host for good: a pre-warm in flight is awaited and its worker
   * stopped with the current one, and none is spawned after. A one-shot run
   * needs no call; it ends with its process.
   */
  async close(): Promise<void> {
    this.#closed = true;
    await this.#replacing?.catch(() => {});
    await this.#stop(this.#worker);
  }

  /** Kill the worker outright, and whatever its service phases spawned. */
  kill(): void {
    this.#aborter.abort();
    // This run's phases are done; the next run's get a live signal.
    this.#aborter = new AbortController();
    this.#worker.peer.close();
    signal(this.#worker.child, "SIGTERM");
  }

  #enqueue(
    target: string,
    run: (scope: Scope) => Promise<unknown>,
  ): Promise<unknown> {
    const channel = this.#channels.get(target);
    if (channel === undefined) {
      throw new RpcFailure(-32000, `target "${target}" has no body running`);
    }
    const served = new Promise((resolve, reject) => {
      channel.push({ run, settle: (run) => run().then(resolve, reject) });
    });
    this.#serving.add(served);
    served.finally(() => this.#serving.delete(served)).catch(() => {});
    return served;
  }

  /** The worker's environment and directory, the base of every spawn for it. */
  #base(): SpawnBase {
    const env = { ...this.#worker.hello.env };
    for (const name of ENGINE_VARIABLES) delete env[name];
    return { env, cwd: this.#worker.hello.cwd };
  }

  async #tool(request: ToolCall, signal: AbortSignal): Promise<unknown> {
    let module: Record<string, unknown>;
    try {
      module = await outsideRuns(() =>
        (this.#options.tools ?? importTool)(request.package, request.version)
      );
    } catch (error) {
      throw new RpcFailure(
        INVALID_PARAMS,
        `tool.call: no @zuke/${request.package}@${request.version}: ${
          reasonOf(error)
        }`,
      );
    }
    let answer: unknown;
    try {
      answer = await callTool(module, request, this.#base());
    } catch (error) {
      // A wrapper whose command the cancel killed throws its own failure;
      // the cancel is the cause, and the answer the worker gets, as for exec.
      if (signal.aborted) throw new RpcFailure(CANCELLED, "cancelled");
      throw error;
    }
    if (signal.aborted) throw new RpcFailure(CANCELLED, "cancelled");
    return answer;
  }

  async #exec(request: ExecRequest, signal: AbortSignal): Promise<unknown> {
    // shortcut: the engine's own environment is not cleared, so a variable the
    // worker lacks but the engine has still reaches the child; add clearEnv
    // once a worker needs an exact environment.
    const base = this.#base();
    let command = new Command([...request.argv])
      .cwd(request.cwd ?? base.cwd)
      .env({ ...base.env, ...request.env })
      .noThrow()
      .signal(signal);
    if (request.stdin !== undefined) command = command.stdin(request.stdin);
    const output = await command;
    if (signal.aborted) throw new RpcFailure(CANCELLED, "cancelled");
    return { code: output.code, stdout: output.stdout, stderr: output.stderr };
  }
}
