// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: `@zuke/release-please` resolves `release-please` from the
 * project's `node_modules/.bin`, driven through a real build and the CLI
 * `main()`. release-please ships only on npm, so a project that installs it as
 * a dev dependency has the binary there and nowhere on `PATH`. An explicit
 * `.toolPath(...)` still wins, which is what Zuke's own `release` target relies
 * on: it installs release-please with `installCli` and passes the result in.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import {
  Build,
  FileTasks,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import {
  ReleasePleaseGithubReleaseSettings,
  ReleasePleaseReleasePrSettings,
} from "../../packages/release-please/mod.ts";
import { runCli } from "./_harness.ts";

/**
 * Plant a `release-please` shim under `<dir>/node_modules/.bin`, under the name
 * the resolver looks for on this OS (a batch shim on Windows), and return its
 * path as the resolver reports it.
 */
async function plantShim(dir: string): Promise<string> {
  const name = RuntimeTasks.os() === "windows"
    ? "release-please.cmd"
    : "release-please";
  await FileTasks.createDirectory(`${dir}/node_modules/.bin`);
  await FileTasks.writeText(`${dir}/node_modules/.bin/${name}`, "");
  return new ReleasePleaseReleasePrSettings().cwd(dir).resolvedArgv()[0] ?? "";
}

test("a build resolves release-please from node_modules/.bin", async () => {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-release-please-")
  );
  try {
    const shim = await plantShim(dir);
    const seen: string[][] = [];
    class Release extends Build {
      releasePr = target().executes(() => {
        seen.push(
          new ReleasePleaseReleasePrSettings().cwd(dir).token("t")
            .resolvedArgv(),
        );
      });
      githubRelease = target().dependsOn(this.releasePr).executes(() => {
        seen.push(
          new ReleasePleaseGithubReleaseSettings().cwd(dir).token("t")
            .resolvedArgv(),
        );
      });
    }
    const { code, err } = await runCli(Release, ["githubRelease"]);
    assertEquals(code, 0, err);
    assertEquals(shim.includes("node_modules"), true, shim);
    assertEquals(seen, [
      [shim, "release-pr", "--token", "t"],
      [shim, "github-release", "--token", "t"],
    ]);
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
});

test("an explicit toolPath still wins over node_modules/.bin", async () => {
  const dir = await FileTasks.makeTempDirectory((s) =>
    s.prefix("zuke-it-release-please-")
  );
  try {
    await plantShim(dir);
    const seen: string[][] = [];
    class Release extends Build {
      release = target().executes(() => {
        seen.push(
          new ReleasePleaseReleasePrSettings().cwd(dir)
            .toolPath("/opt/tools/release-please").resolvedArgv(),
        );
      });
    }
    const { code, err } = await runCli(Release, ["release"]);
    assertEquals(code, 0, err);
    assertEquals(seen, [["/opt/tools/release-please", "release-pr"]]);
  } finally {
    await FileTasks.remove(dir, { recursive: true });
  }
});
