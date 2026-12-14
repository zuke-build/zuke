// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Settings for the commands that produce output from a project: `astro build`
 * and `astro sync`.
 *
 * @module
 */

import { AstroProjectSettings } from "./settings.ts";

/** Settings for `astro build` (build the site for deployment). */
export class AstroBuildSettings extends AstroProjectSettings {
  #devOutput = false;
  #timings = false;

  /** Build with development-mode output, for debugging (`--devOutput`). */
  devOutput(): this {
    this.#devOutput = true;
    return this;
  }

  /** Print a summary of where the build spent its time (`--timings`). */
  timings(): this {
    this.#timings = true;
    return this;
  }

  /** The subcommand: `build`. */
  protected override subcommand(): string[] {
    return ["build"];
  }

  /** The common flags, then the build ones. */
  protected override optionArgs(): string[] {
    const argv = super.optionArgs();
    if (this.#devOutput) argv.push("--devOutput");
    if (this.#timings) argv.push("--timings");
    return argv;
  }
}

/**
 * Settings for `astro sync` (generate the TypeScript types for every Astro
 * module, without building).
 */
export class AstroSyncSettings extends AstroProjectSettings {
  /** The subcommand: `sync`. */
  protected override subcommand(): string[] {
    return ["sync"];
  }
}
