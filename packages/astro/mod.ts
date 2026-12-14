// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * `@zuke/astro` — typed `AstroTasks` wrappers for the Astro CLI
 * ([astro.build](https://astro.build)), for use in Zuke builds.
 *
 * ```ts
 * import { AstroTasks } from "@zuke/astro";
 *
 * await AstroTasks.check((s) => s.minimumFailingSeverity("warning"));
 * await AstroTasks.build((s) => s.site("https://example.com").outDir("dist"));
 * ```
 *
 * @module
 */

export {
  AstroAddSettings,
  AstroBuildSettings,
  AstroCheckSettings,
  AstroDevSettings,
  AstroInfoSettings,
  AstroLogsSettings,
  AstroPreviewSettings,
  AstroProjectSettings,
  type AstroServer,
  AstroServerControlSettings,
  AstroServerSettings,
  type AstroServerVerb,
  AstroSettings,
  type AstroSeverity,
  AstroStatusSettings,
  AstroStopSettings,
  AstroSyncSettings,
  AstroTasks,
  type AstroTasksApi,
} from "./src/astro.ts";
