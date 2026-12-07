// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: the CLI embed record's sync-then-check flow, driven through
 * the real CLI `main()` — a fixture build whose targets call `syncCliEmbed` /
 * `checkCliEmbed` the way `build.ts`'s `cliEmbedSync` / `cliEmbedCheck` do,
 * proving a change to an embedded package fails the check until the record
 * is synced.
 */

import { test } from "../_testing.ts";
import { Build, FileTasks, target } from "../../packages/core/mod.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { withTemp } from "../_temp.ts";
import { checkCliEmbed, syncCliEmbed } from "../../build/cli_embed.ts";
import { runCli } from "./_harness.ts";

/** A fixture mirroring build.ts's cliEmbedSync/cliEmbedCheck wiring. */
function fixture(root: string): new () => Build {
  const packages = ["core", "ai"];
  return class CliEmbedDemo extends Build {
    cliEmbedSync = target().executes(async () => {
      await syncCliEmbed(root, packages);
    });
    cliEmbedCheck = target().executes(async () => {
      const stale = await checkCliEmbed(root, packages);
      if (stale.length > 0) {
        throw new Error(
          `embedded.sha256 is out of date:\n  ${stale.join("\n  ")}`,
        );
      }
    });
  };
}

test("a change to an embedded package fails the check until it is synced", async () => {
  await withTemp(async (root) => {
    for (const name of ["core", "ai", "cli"]) {
      await FileTasks.createDirectory(`${root}/packages/${name}/src`);
    }
    await FileTasks.writeText(`${root}/packages/core/mod.ts`, "export {};\n");
    await FileTasks.writeText(`${root}/packages/ai/mod.ts`, "export {};\n");
    const Demo = fixture(root);

    assertEquals((await runCli(Demo, ["cliEmbedCheck"])).code, 1);
    assertEquals((await runCli(Demo, ["cliEmbedSync"])).code, 0);
    assertEquals((await runCli(Demo, ["cliEmbedCheck"])).code, 0);

    await FileTasks.writeText(
      `${root}/packages/ai/src/provider.ts`,
      "export const claudeCode = true;\n",
    );
    const stale = await runCli(Demo, ["cliEmbedCheck"]);
    assertEquals(stale.code, 1);
    assertStringIncludes(stale.out + stale.err, "ai (changed)");

    assertEquals((await runCli(Demo, ["cliEmbedSync"])).code, 0);
    assertEquals((await runCli(Demo, ["cliEmbedCheck"])).code, 0);
  });
});
