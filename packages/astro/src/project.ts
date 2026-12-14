// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Settings for the commands that manage a project rather than build it:
 * `astro add` and `astro info`.
 *
 * @module
 */

import { AstroSettings } from "./settings.ts";

/** Settings for `astro add` (install and configure integrations). */
export class AstroAddSettings extends AstroSettings {
  readonly #integrations: string[] = [];
  #yes = false;

  /**
   * The integrations to add, e.g. `react` or `@astrojs/tailwind` (positional).
   * Calls accumulate; at least one is required.
   */
  integrations(name: string, ...more: string[]): this {
    this.#integrations.push(name, ...more);
    return this;
  }

  /**
   * Accept every prompt (`--yes`) — a build has no one to answer them, so
   * without it the command waits on stdin.
   */
  yes(): this {
    this.#yes = true;
    return this;
  }

  /** The subcommand and the integrations: `add <integrations...>`. */
  protected override subcommand(): string[] {
    if (this.#integrations.length === 0) {
      throw new Error(
        "AstroTasks.add: name at least one integration with .integrations().",
      );
    }
    return ["add", ...this.#integrations];
  }

  /** The shared flags, then `--yes`. */
  protected override optionArgs(): string[] {
    const argv = super.optionArgs();
    if (this.#yes) argv.push("--yes");
    return argv;
  }
}

/** Settings for `astro info` (report the project's environment, for bug reports). */
export class AstroInfoSettings extends AstroSettings {
  #copy = false;

  /** Copy the report to the clipboard without asking (`--copy`). */
  copy(): this {
    this.#copy = true;
    return this;
  }

  /** The subcommand: `info`. */
  protected override subcommand(): string[] {
    return ["info"];
  }

  /** The shared flags, then `--copy`. */
  protected override optionArgs(): string[] {
    const argv = super.optionArgs();
    if (this.#copy) argv.push("--copy");
    return argv;
  }
}
