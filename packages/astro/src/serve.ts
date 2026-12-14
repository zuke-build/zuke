// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Settings for the commands that serve a project: `astro dev` and
 * `astro preview`. Their flags live on {@link AstroServerSettings}.
 *
 * @module
 */

import { AstroServerSettings } from "./settings.ts";

/** Settings for `astro dev` (the development server). */
export class AstroDevSettings extends AstroServerSettings {
  /** The subcommand: `dev`. */
  protected override subcommand(): string[] {
    return ["dev"];
  }
}

/** Settings for `astro preview` (serve the built site locally). */
export class AstroPreviewSettings extends AstroServerSettings {
  /** The subcommand: `preview`. */
  protected override subcommand(): string[] {
    return ["preview"];
  }
}
