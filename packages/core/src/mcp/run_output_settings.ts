// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * {@link RunOutputSettings}: how a {@link "./run_output.ts".RunOutput} is set
 * up, through the lambda its constructor takes. Internal (not a published
 * entrypoint).
 *
 * @module
 */

import type { ByteWriter } from "../ambient_output.ts";
import type { Environment } from "../credential_env.ts";

/**
 * How much of a run's output is kept, where it goes once sealed and what it is
 * masked against. Every setting is optional; one left unset takes the default
 * each setter names.
 *
 * ```ts
 * new RunOutput((s) => s.maxBytes(1024).log(stderr).env({}));
 * ```
 */
export class RunOutputSettings {
  /** The most bytes kept; see {@link maxBytes}. */
  maxBytes_?: number;

  /** Where output goes once sealed; see {@link log}. */
  log_?: ByteWriter;

  /** The environment whose credentials are masked; see {@link env}. */
  env_?: Environment;

  /**
   * The most bytes kept; older output is dropped first. By default the capture
   * cap, `DEFAULT_MAX_CAPTURED_BYTES`.
   */
  maxBytes(bytes: number): this {
    this.maxBytes_ = bytes;
    return this;
  }

  /**
   * Where output goes once the capture is sealed: the server's log. By default
   * the process's stderr.
   */
  log(log: ByteWriter): this {
    this.log_ = log;
    return this;
  }

  /**
   * The environment whose credential-named variables are masked too (see
   * `../credential_env.ts`). By default the process's own.
   */
  env(env: Environment): this {
    this.env_ = env;
    return this;
  }
}
