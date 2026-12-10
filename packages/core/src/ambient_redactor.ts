// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The ambient {@link Redactor} for command lines.
 *
 * The executor seeds a redactor with every `secret` parameter's resolved value
 * and runs the plan inside {@link withAmbientRedactor} (see `./executor.ts`).
 * {@link "./shell.ts".Command.commandLine} then masks those values, so the
 * diagnostic form of a command — the dry-run echo, a `CommandError` message, a
 * {@link "./shell.ts".SpawnedProcess}'s recorded line — can never carry a secret
 * that a target passed as an argv token. The argv handed to the operating system
 * is untouched: masking happens only where the line is rendered for a human.
 *
 * This is belt-and-braces with the redacting {@link "./reporter.ts".Reporter}:
 * that one masks everything Zuke prints, while this one keeps the secret out of
 * the string in the first place — including a line a target body prints itself,
 * which never passes through the reporter at all.
 *
 * Like the ambient signal, it lives in an `AsyncLocalStorage`, so it is scoped to
 * the run's async subtree: concurrent runs do not see each other's, and nothing
 * is left behind when a run ends. Internal (not a published entrypoint).
 *
 * @module
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { Redactor } from "./redact.ts";
import { credentialEnvRedactor, type Environment } from "./credential_env.ts";

/** Per-async-context store holding the current run's redactor. */
const storage = new AsyncLocalStorage<Redactor>();

/** The redactor in effect, read when a command line is rendered. */
export function ambientRedactor(): Redactor | undefined {
  return storage.getStore();
}

/**
 * Run `fn` with `redactor` installed as the ambient redactor for its entire
 * async subtree, returning `fn`'s result. Confined to this call — not visible to
 * concurrent runs, and needs no manual teardown.
 */
export function withAmbientRedactor<T>(
  redactor: Redactor,
  fn: () => Promise<T>,
): Promise<T> {
  return storage.run(redactor, fn);
}

/** Mask every registered secret in `line`, or return it unchanged if none. */
export function redactLine(line: string): string {
  const redactor = ambientRedactor();
  return redactor === undefined ? line : redactor.redact(line);
}

/**
 * Where {@link announceRunRedactor} records the redactor of each run started
 * inside {@link RunRedactors.run}.
 */
const observers = new AsyncLocalStorage<Redactor[]>();

/**
 * The redactors of every run {@link "./executor.ts".execute} starts inside
 * {@link RunRedactors.run}, and the one way to mask text with them.
 *
 * A caller that captures a run's raw output — the bytes a target body's `$`
 * commands and console write, which never pass through the reporter — masks it
 * with these, so the same secrets the reporter masks, including a value
 * registered at run time, are masked there too. The run's own redactor is
 * created inside `execute` and seeded there, so this is the only way to reach
 * it without widening `execute`'s public options. Both the MCP run capture
 * (`./mcp/run_output.ts`) and `--mask-output` (`./masked_output.ts`) mask
 * through it, so the two cannot come to mask differently.
 *
 * It also masks the credentials in the environment the runs read (see
 * `./credential_env.ts`), which a body can print without registering.
 */
export class RunRedactors {
  /** The redactor of each run started so far, in the order they started. */
  readonly #redactors: Redactor[] = [];
  /** The credential-named variables of the runs' environment. */
  readonly #environment: Redactor;

  /** @param env The environment the runs read; this process's by default. */
  constructor(env?: Environment) {
    this.#environment = credentialEnvRedactor(env);
  }

  /**
   * Run `fn`, recording the redactor of every run it starts, and return its
   * result.
   */
  run<T>(fn: () => Promise<T>): Promise<T> {
    return observers.run(this.#redactors, fn);
  }

  /**
   * Mask `text` with every recorded run's redactor, then with the environment's
   * credentials. A run masks with its own; a target body that embeds `execute`
   * adds its run's, applied after. A registered secret that holds a credential
   * from the environment is so masked whole before its part is.
   */
  redact(text: string): string {
    let out = text;
    for (const redactor of this.#redactors) out = redactor.redact(out);
    return this.#environment.redact(out);
  }
}

/**
 * Record `redactor` as the redactor of a run starting now, for the enclosing
 * {@link RunRedactors.run}, if any. Called once per run by the executor.
 */
export function announceRunRedactor(redactor: Redactor): void {
  observers.getStore()?.push(redactor);
}
