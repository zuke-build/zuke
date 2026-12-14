// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Settings for `astro check`: run diagnostics (type checking included) over a
 * project.
 *
 * @module
 */

import type { PathLike } from "@zuke/core/tooling";
import { AstroSettings } from "./settings.ts";

/** A diagnostic severity `astro check` reports or fails on. */
export type AstroSeverity = "error" | "warning" | "hint";

/** Settings for `astro check` (diagnostics, type checking included). */
export class AstroCheckSettings extends AstroSettings {
  #watch = false;
  #tsconfig?: string;
  #minimumFailingSeverity?: AstroSeverity;
  #minimumSeverity?: AstroSeverity;
  #preserveWatchOutput = false;
  #noSync = false;

  /** Keep checking as files change (`--watch`). */
  watch(): this {
    this.#watch = true;
    return this;
  }

  /** Use this `tsconfig.json` (`--tsconfig`). */
  tsconfig(path: PathLike): this {
    this.#tsconfig = String(path);
    return this;
  }

  /**
   * The lowest severity that fails the check (`--minimumFailingSeverity`;
   * Astro's default is `error`).
   */
  minimumFailingSeverity(severity: AstroSeverity): this {
    this.#minimumFailingSeverity = severity;
    return this;
  }

  /**
   * The lowest severity reported (`--minimumSeverity`; Astro's default is
   * `hint`).
   */
  minimumSeverity(severity: AstroSeverity): this {
    this.#minimumSeverity = severity;
    return this;
  }

  /** Do not clear the output between checks in watch mode (`--preserveWatchOutput`). */
  preserveWatchOutput(): this {
    this.#preserveWatchOutput = true;
    return this;
  }

  /** Skip the `astro sync` that runs before the check (`--noSync`). */
  noSync(): this {
    this.#noSync = true;
    return this;
  }

  /** The subcommand: `check`. */
  protected override subcommand(): string[] {
    return ["check"];
  }

  /** The shared flags, then the check ones. */
  protected override optionArgs(): string[] {
    const argv = super.optionArgs();
    if (this.#watch) argv.push("--watch");
    if (this.#tsconfig !== undefined) argv.push("--tsconfig", this.#tsconfig);
    if (this.#minimumFailingSeverity !== undefined) {
      argv.push("--minimumFailingSeverity", this.#minimumFailingSeverity);
    }
    if (this.#minimumSeverity !== undefined) {
      argv.push("--minimumSeverity", this.#minimumSeverity);
    }
    if (this.#preserveWatchOutput) argv.push("--preserveWatchOutput");
    if (this.#noSync) argv.push("--noSync");
    return argv;
  }
}
