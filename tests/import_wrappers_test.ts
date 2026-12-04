// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Every row of `zuke import`'s typed-wrapper table (`WRAPPERS`, in
 * `packages/cli/src/import_wrappers.ts`) against the real package it names.
 * An imported command is only as faithful as its row: the task must exist,
 * build exactly `[bin, ...sub]` when left unconfigured (so `.args(...)` makes
 * up the rest of the script's argv), and resolve its tool the way the row says
 * — the generator adds `.fromNodeModules()` or `.fromPath()` only where the
 * row's mode differs from what the script needs.
 *
 * It lives at the root because `@zuke/cli` may not depend on the wrappers it
 * names (`PACKAGE_DEPENDENCIES`); the generated build imports them instead.
 *
 * @module
 */

import { FileTasks, RuntimeTasks } from "@zuke/core";
import { ToolSettings } from "@zuke/core/tooling";
import * as biome from "@zuke/biome";
import * as cspell from "@zuke/cspell";
import * as cypress from "@zuke/cypress";
import * as dpdm from "@zuke/dpdm";
import * as dprint from "@zuke/dprint";
import * as eslint from "@zuke/eslint";
import * as git from "@zuke/git";
import * as husky from "@zuke/husky";
import * as jest from "@zuke/jest";
import * as knip from "@zuke/knip";
import * as lintStaged from "@zuke/lint-staged";
import * as nest from "@zuke/nest";
import * as openapiTs from "@zuke/openapi-ts";
import * as orval from "@zuke/orval";
import * as oxlint from "@zuke/oxlint";
import * as playwright from "@zuke/playwright";
import * as redocly from "@zuke/redocly";
import * as releasePlease from "@zuke/release-please";
import * as storybook from "@zuke/storybook";
import * as terraform from "@zuke/terraform";
import * as tofu from "@zuke/tofu";
import * as tsc from "@zuke/tsc";
import * as tscAlias from "@zuke/tsc-alias";
import * as tsdown from "@zuke/tsdown";
import * as tsup from "@zuke/tsup";
import * as vite from "@zuke/vite";
import * as vitest from "@zuke/vitest";
import { test } from "./_testing.ts";
import { assertEquals } from "./_assert.ts";
import { withEnv } from "./_env.ts";
import { withTemp } from "./_temp.ts";
import { WRAPPERS } from "../packages/cli/src/import_wrappers.ts";

/** Each wrapper package the table names, by its name after `@zuke/`. */
const MODULES: Readonly<Record<string, object>> = {
  biome,
  cspell,
  cypress,
  dpdm,
  dprint,
  eslint,
  git,
  husky,
  jest,
  knip,
  "lint-staged": lintStaged,
  nest,
  "openapi-ts": openapiTs,
  orval,
  oxlint,
  playwright,
  redocly,
  "release-please": releasePlease,
  storybook,
  terraform,
  tofu,
  tsc,
  "tsc-alias": tscAlias,
  tsdown,
  tsup,
  vite,
  vitest,
};

/** Whether `value` is an object whose fields can be read by name. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Thrown from inside a task's settings lambda so nothing is ever spawned. */
class Stop extends Error {}

/**
 * The argv a task builds unconfigured, and its first word once resolved from
 * `dir` — read inside the settings lambda, which then throws so the tool never
 * runs.
 */
async function probe(
  task: unknown,
  dir: string,
): Promise<{ argv: string[]; resolved: string }> {
  if (typeof task !== "function") throw new Error("not a task");
  let seen: { argv: string[]; resolved: string } | undefined;
  try {
    await task((s: unknown) => {
      if (!(s instanceof ToolSettings)) throw new Error("not ToolSettings");
      const argv = s.argv();
      seen = { argv, resolved: s.cwd(dir).resolvedArgv()[0] ?? "" };
      throw new Stop();
    });
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
  }
  if (seen === undefined) throw new Error("the settings lambda never ran");
  return seen;
}

test("every typed-wrapper row runs its command through a real task", async () => {
  await withEnv(
    { ZUKE_TOOL_RESOLUTION: undefined },
    () =>
      withTemp(async (dir) => {
        // A node_modules/.bin holding every binary, so a wrapper that resolves
        // through it finds the shim and one that resolves on PATH ignores it.
        const shim = RuntimeTasks.os() === "windows" ? ".cmd" : "";
        await FileTasks.createDirectory(`${dir}/node_modules/.bin`);
        for (const bin of new Set(WRAPPERS.map((r) => r.bin))) {
          await FileTasks.writeText(
            `${dir}/node_modules/.bin/${bin}${shim}`,
            "",
          );
        }
        for (const row of WRAPPERS) {
          const label = `${row.object}.${row.method} for ${
            [row.bin, ...row.sub].join(" ")
          }`;
          const tasks = MODULES[row.pkg];
          const object = isRecord(tasks) ? tasks[row.object] : undefined;
          const task = isRecord(object) ? object[row.method] : undefined;
          const { argv, resolved } = await probe(task, dir);
          assertEquals(argv, [row.bin, ...row.sub], label);
          assertEquals(
            resolved === row.bin ? "path" : "node_modules",
            row.resolution,
            label,
          );
        }
      }),
  );
});

test("the table names a package for every wrapper it maps", () => {
  assertEquals(
    [...new Set(WRAPPERS.map((r) => r.pkg))].sort(),
    Object.keys(MODULES).sort(),
  );
});
