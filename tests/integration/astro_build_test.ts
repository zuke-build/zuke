// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration coverage for `@zuke/astro`: a real build, driven through the CLI
 * `main()` entry point, that syncs a site's types and then builds it in
 * dependency order — and fails the run before the build when `astro sync`
 * fails.
 *
 * Hermetic per AGENTS.md guideline 5: the "astro" is the running runtime.
 * Deno 2 runs `deno <file> <args…>` as a script, as Node does, so a wrapper
 * pointed at `RuntimeTasks.execPath()` from a directory holding scripts named
 * after the subcommands (`sync`, `build`) spawns them with the wrapper's real
 * argv, which each prints back. The subcommands `astro` shares with `deno`
 * (`check`, `add`, `info`) cannot be faked this way; their argv is covered by
 * the package's unit tests.
 *
 * @module
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import { withTemp } from "../_temp.ts";
import {
  Build,
  FileTasks,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { AstroTasks } from "../../packages/astro/mod.ts";
import { runCli } from "./_harness.ts";

/** A fake subcommand script: prints its argv as JSON, then exits with `code`. */
function fake(code: number): string {
  return `console.log(JSON.stringify(process.argv.slice(2))); process.exit(${code});`;
}

/** A site's build, recording each `astro` call's argv into `calls`. */
function siteBuild(dir: string, calls: string[][]) {
  const record = (stdout: string) => calls.push(JSON.parse(stdout));
  return class Site extends Build {
    sync = target().executes(async () => {
      const out = await AstroTasks.sync((s) =>
        s.toolPath(RuntimeTasks.execPath()).cwd(dir).force().mode("staging")
      );
      record(out.stdout);
    });
    site = target().dependsOn(this.sync).executes(async () => {
      const out = await AstroTasks.build((s) =>
        s.toolPath(RuntimeTasks.execPath()).cwd(dir)
          .site("https://example.com").outDir("dist").timings()
      );
      record(out.stdout);
    });
  };
}

/** Run the site build against fake `sync` and `build` scripts in a temp dir. */
async function runSite(
  syncCode: number,
): Promise<{ code: number; calls: string[][] }> {
  const calls: string[][] = [];
  let code = -1;
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/sync`, fake(syncCode));
    await FileTasks.writeText(`${dir}/build`, fake(0));
    ({ code } = await runCli(siteBuild(dir, calls), ["site"]));
  });
  return { code, calls };
}

test("astro: a build syncs the site's types, then builds it", async () => {
  const { code, calls } = await runSite(0);
  assertEquals(code, 0);
  assertEquals(calls, [
    ["--mode", "staging", "--force"],
    ["--site", "https://example.com", "--outDir", "dist", "--timings"],
  ]);
});

test("astro: a failing sync fails the run before the build", async () => {
  const { code, calls } = await runSite(1);
  assertEquals(code, 1);
  // The wrapper threw on the non-zero exit, so nothing was recorded.
  assertEquals(calls, []);
});
