// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * `AstroTasks` — typed task functions for the [Astro](https://astro.build)
 * CLI, in the settings-lambda style: configure a fluent settings object in a
 * lambda, and the task function builds the command line and executes it.
 *
 * ```ts
 * import { AstroTasks } from "@zuke/astro";
 * await AstroTasks.check((s) => s.minimumFailingSeverity("warning"));
 * await AstroTasks.build((s) => s.site("https://example.com").outDir("dist"));
 * ```
 *
 * Arguments stay a discrete argv array end-to-end — never a concatenated shell
 * string — so command construction is injection-free.
 *
 * @module
 */

import { type Configure, runSettings } from "@zuke/core/tooling";
import type { CommandOutput } from "@zuke/core/shell";
import { AstroBuildSettings, AstroSyncSettings } from "./build.ts";
import { AstroCheckSettings } from "./check.ts";
import {
  AstroLogsSettings,
  AstroStatusSettings,
  AstroStopSettings,
} from "./control.ts";
import { AstroAddSettings, AstroInfoSettings } from "./project.ts";
import { AstroDevSettings, AstroPreviewSettings } from "./serve.ts";

export {
  AstroProjectSettings,
  AstroServerSettings,
  AstroSettings,
} from "./settings.ts";
export { AstroBuildSettings, AstroSyncSettings } from "./build.ts";
export { AstroCheckSettings, type AstroSeverity } from "./check.ts";
export {
  AstroLogsSettings,
  type AstroServer,
  AstroServerControlSettings,
  type AstroServerVerb,
  AstroStatusSettings,
  AstroStopSettings,
} from "./control.ts";
export { AstroAddSettings, AstroInfoSettings } from "./project.ts";
export { AstroDevSettings, AstroPreviewSettings } from "./serve.ts";

/** The shape of {@link AstroTasks}. */
export interface AstroTasksApi {
  /** Start the development server: `astro dev`. */
  dev(configure?: Configure<AstroDevSettings>): Promise<CommandOutput>;
  /** Build the site for deployment: `astro build`. */
  build(configure?: Configure<AstroBuildSettings>): Promise<CommandOutput>;
  /** Serve the built site locally: `astro preview`. */
  preview(configure?: Configure<AstroPreviewSettings>): Promise<CommandOutput>;
  /** Run diagnostics, type checking included: `astro check`. */
  check(configure?: Configure<AstroCheckSettings>): Promise<CommandOutput>;
  /** Generate the types for every Astro module: `astro sync`. */
  sync(configure?: Configure<AstroSyncSettings>): Promise<CommandOutput>;
  /** Install and configure integrations: `astro add <integrations...>`. */
  add(configure: Configure<AstroAddSettings>): Promise<CommandOutput>;
  /** Report the project's environment: `astro info`. */
  info(configure?: Configure<AstroInfoSettings>): Promise<CommandOutput>;
  /** Stop a background server: `astro dev stop` (or `preview stop`). */
  stop(configure?: Configure<AstroStopSettings>): Promise<CommandOutput>;
  /** Report a background server's state: `astro dev status` (or `preview status`). */
  status(configure?: Configure<AstroStatusSettings>): Promise<CommandOutput>;
  /** Print a background server's output: `astro dev logs` (or `preview logs`). */
  logs(configure?: Configure<AstroLogsSettings>): Promise<CommandOutput>;
}

/** Typed task functions for the `astro` CLI. */
export const AstroTasks: AstroTasksApi = {
  dev(configure?: Configure<AstroDevSettings>): Promise<CommandOutput> {
    return runSettings(new AstroDevSettings(), configure);
  },
  build(configure?: Configure<AstroBuildSettings>): Promise<CommandOutput> {
    return runSettings(new AstroBuildSettings(), configure);
  },
  preview(configure?: Configure<AstroPreviewSettings>): Promise<CommandOutput> {
    return runSettings(new AstroPreviewSettings(), configure);
  },
  check(configure?: Configure<AstroCheckSettings>): Promise<CommandOutput> {
    return runSettings(new AstroCheckSettings(), configure);
  },
  sync(configure?: Configure<AstroSyncSettings>): Promise<CommandOutput> {
    return runSettings(new AstroSyncSettings(), configure);
  },
  add(configure: Configure<AstroAddSettings>): Promise<CommandOutput> {
    return runSettings(new AstroAddSettings(), configure);
  },
  info(configure?: Configure<AstroInfoSettings>): Promise<CommandOutput> {
    return runSettings(new AstroInfoSettings(), configure);
  },
  stop(configure?: Configure<AstroStopSettings>): Promise<CommandOutput> {
    return runSettings(new AstroStopSettings(), configure);
  },
  status(configure?: Configure<AstroStatusSettings>): Promise<CommandOutput> {
    return runSettings(new AstroStatusSettings(), configure);
  },
  logs(configure?: Configure<AstroLogsSettings>): Promise<CommandOutput> {
    return runSettings(new AstroLogsSettings(), configure);
  },
};
