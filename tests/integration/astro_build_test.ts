// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration coverage for `@zuke/astro`: real builds, driven through the CLI
 * `main()` entry point, that sync a site's types and then build it in
 * dependency order (failing the run before the build when `astro sync` fails),
 * and that start, check and stop a background dev server.
 *
 * Hermetic per AGENTS.md guideline 5: the "astro" is the running runtime.
 * Deno 2 runs `deno <file> <args…>` as a script, as Node does, so a wrapper
 * pointed at `RuntimeTasks.execPath()` from a directory holding scripts named
 * after the subcommands (`sync`, `build`, `dev`) spawns them with the
 * wrapper's real argv, which each prints back. The background-server
 * subcommands run as `dev stop`, so the `dev` script receives `stop` first.
 * The subcommands `astro` shares with `deno` (`check`, `add`, `info`) cannot be
 * faked this way; their argv is covered by the package's unit tests.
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

/**
 * A build that starts a background dev server, checks it, reads the preview
 * server's logs, then stops the dev server.
 */
function serverBuild(dir: string, calls: string[][]) {
  const record = (stdout: string) => calls.push(JSON.parse(stdout));
  const astro = RuntimeTasks.execPath();
  return class Server extends Build {
    start = target().executes(async () => {
      record(
        (await AstroTasks.dev((s) =>
          s.toolPath(astro).cwd(dir).port(4322).background()
        )).stdout,
      );
    });
    status = target().dependsOn(this.start).executes(async () => {
      record(
        (await AstroTasks.status((s) => s.toolPath(astro).cwd(dir).json()))
          .stdout,
      );
    });
    logs = target().dependsOn(this.status).executes(async () => {
      record(
        (await AstroTasks.logs((s) =>
          s.toolPath(astro).cwd(dir).server("preview").follow()
        )).stdout,
      );
    });
    stop = target().dependsOn(this.logs).executes(async () => {
      record((await AstroTasks.stop((s) => s.toolPath(astro).cwd(dir))).stdout);
    });
  };
}

test("astro: a build starts a background server, checks it, reads preview logs, then stops it", async () => {
  const calls: string[][] = [];
  let code = -1;
  await withTemp(async (dir) => {
    // The server is the first word, so the `dev` script serves start, status
    // and stop, and the `preview` script serves the preview server's logs.
    await FileTasks.writeText(`${dir}/dev`, fake(0));
    await FileTasks.writeText(`${dir}/preview`, fake(0));
    ({ code } = await runCli(serverBuild(dir, calls), ["stop"]));
  });
  assertEquals(code, 0);
  assertEquals(calls, [
    ["--port", "4322", "--background"],
    ["status", "--json"],
    ["logs", "--follow"],
    ["stop"],
  ]);
});
