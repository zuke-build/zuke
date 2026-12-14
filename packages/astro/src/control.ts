// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Settings for the subcommands that manage a background server started with
 * `background()`: `astro <server> stop`, `status` and `logs`, where `<server>`
 * is `dev` or `preview`.
 *
 * @module
 */

import { AstroSettings } from "./settings.ts";

/** The server a background-server subcommand acts on. */
export type AstroServer = "dev" | "preview";

/**
 * Base for the background-server subcommands: which server they act on, `dev`
 * unless {@link server} says otherwise.
 */
export abstract class AstroServerControlSettings extends AstroSettings {
  #server: AstroServer = "dev";

  /** Act on this server, `dev` (the default) or `preview` (the first word). */
  server(name: AstroServer): this {
    this.#server = name;
    return this;
  }

  /** The verb after the server: `stop`, `status` or `logs`. */
  protected abstract verb(): string;

  /** The server, then the verb: `dev stop`. */
  protected override subcommand(): string[] {
    return [this.#server, this.verb()];
  }
}

/** Settings for `astro <server> stop` (stop the project's background server). */
export class AstroStopSettings extends AstroServerControlSettings {
  /** The verb: `stop`. */
  protected override verb(): string {
    return "stop";
  }
}

/**
 * Settings for `astro <server> status` (report whether the project's
 * background server is running, and where).
 */
export class AstroStatusSettings extends AstroServerControlSettings {
  /** The verb: `status`. */
  protected override verb(): string {
    return "status";
  }
}

/** Settings for `astro <server> logs` (print the background server's output). */
export class AstroLogsSettings extends AstroServerControlSettings {
  #follow = false;

  /**
   * Keep streaming new output, like `tail -f` (`--follow`). The task then runs
   * until the server stops or the process is killed.
   */
  follow(): this {
    this.#follow = true;
    return this;
  }

  /** The verb: `logs`. */
  protected override verb(): string {
    return "logs";
  }

  /** The shared flags, then `--follow`. */
  protected override optionArgs(): string[] {
    const argv = super.optionArgs();
    if (this.#follow) argv.push("--follow");
    return argv;
  }
}
