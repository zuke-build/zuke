// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * {@link MaskedOutputSettings}: how a {@link "./masked_output.ts".MaskedOutput}
 * is set up, through the lambda its constructor takes. Internal (not a
 * published entrypoint).
 *
 * @module
 */

import type { OutputSink } from "./ambient_output.ts";
import type { Environment } from "./credential_env.ts";

/**
 * Where masked output goes and what it is masked against. Every setting is
 * optional; one left unset takes the default each setter names.
 *
 * ```ts
 * new MaskedOutput((s) => s.to(sink).runnerLog(false).env({}));
 * ```
 */
export class MaskedOutputSettings {
  /** Where masked output goes; see {@link to}. */
  to_?: OutputSink;

  /** How much of an unfinished line is held; see {@link maxLineChars}. */
  maxLineChars_?: number;

  /** Whether the output is a GitHub Actions runner's log; see {@link runnerLog}. */
  runnerLog_?: boolean;

  /** The environment whose credentials are masked; see {@link env}. */
  env_?: Environment;

  /**
   * Where masked output goes. By default, where it would have gone unmasked:
   * the enclosing output sink, or else the process's own streams.
   */
  to(sink: OutputSink): this {
    this.to_ = sink;
    return this;
  }

  /**
   * How much of an unfinished line is held: past twice this, all but its
   * newest `chars` characters are released, masked. By default the capture
   * cap, `DEFAULT_MAX_CAPTURED_BYTES`.
   */
  maxLineChars(chars: number): this {
    this.maxLineChars_ = chars;
    return this;
  }

  /**
   * Whether the output is a GitHub Actions runner's log, where each
   * `::add-mask::` line is passed on as printed so the runner learns the value
   * it masks. By default, whether the run is on GitHub Actions.
   */
  runnerLog(isRunnerLog: boolean): this {
    this.runnerLog_ = isRunnerLog;
    return this;
  }

  /**
   * The environment whose credential-named variables are masked too (see
   * `./credential_env.ts`). By default the process's own.
   */
  env(env: Environment): this {
    this.env_ = env;
    return this;
  }
}
