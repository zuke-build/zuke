// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: `zuke <command> --help` for the commands the global CLI keeps
 * for itself. Drives `@zuke/cli`'s real `main()` with every production seam —
 * the real filesystem host, the real build probe and runner — in a scratch
 * project, and proves the help is answered by the CLI and nothing else: no
 * file is written or rewritten, and the project's build is not run.
 *
 * The bug this guards: `zuke import --help`, typed to read the flags, ran a
 * real import into the directory it was typed in, writing a build file,
 * launchers and `zuke.json` and rewriting `package.json` and `.gitignore`.
 */

import { FileTasks } from "@zuke/core";
import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { entryNames, withTempCwd } from "../_temp.ts";
import { defaultPrompter, main } from "../../packages/cli/mod.ts";
import { defaultHost, type SetupHost } from "../../packages/cli/src/setup.ts";

/** The real host, with its log captured. */
function recordingHost(): SetupHost & { logs: string[] } {
  const logs: string[] = [];
  return { ...defaultHost, logs, log: (line) => void logs.push(line) };
}

/** A project with scripts to import, as an unrelated repository has. */
const FILES: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({
    name: "unrelated",
    private: true,
    scripts: { build: "tsc", test: "vitest" },
  }),
  ".gitignore": "node_modules/\n",
};

/** Plant {@link FILES} in `dir`. */
async function plant(dir: string): Promise<void> {
  for (const [name, text] of Object.entries(FILES)) {
    await FileTasks.writeText(`${dir}/${name}`, text);
  }
}

/** Assert `dir` holds exactly {@link FILES}, byte for byte, and `extra`. */
async function assertUntouched(
  dir: string,
  extra: Readonly<Record<string, string>> = {},
): Promise<void> {
  const expected = { ...FILES, ...extra };
  assertEquals(await entryNames(dir), Object.keys(expected).sort());
  for (const [name, text] of Object.entries(expected)) {
    assertEquals(await FileTasks.readText(`${dir}/${name}`), text, name);
  }
}

test("zuke import --help in an unrelated repository prints usage and writes nothing", async () => {
  await withTempCwd(async (dir) => {
    await plant(dir);
    for (const args of [["import", "--help"], ["import", "-h"]]) {
      const host = recordingHost();
      const code = await main(args, host, defaultPrompter);
      const out = host.logs.join("\n");
      assertEquals(code, 0, out);
      assertStringIncludes(out, "Usage:\n  zuke import [options]");
      assertStringIncludes(out, "Import options:");
      assertStringIncludes(out, "--from <source>");
      await assertUntouched(dir);
    }
  });
});

test("zuke setup --help with --yes beside it still only prints usage", async () => {
  await withTempCwd(async (dir) => {
    await plant(dir);
    const host = recordingHost();
    const code = await main(
      ["setup", "--yes", "--force", "--help"],
      host,
      defaultPrompter,
    );
    assertEquals(code, 0);
    assertStringIncludes(host.logs.join("\n"), "Setup options:");
    await assertUntouched(dir);
  });
});

test("a command's --help inside a project is the CLI's, not forwarded to the build", async () => {
  await withTempCwd(async (dir) => {
    await plant(dir);
    // A build that would leave a mark if it ran: `--help` forwarded to it
    // would run the build file.
    const zukeJson = JSON.stringify({ build: "build.ts" });
    const buildTs = `await Deno.writeTextFile("ran.txt", "ran");\n`;
    await FileTasks.writeText(`${dir}/zuke.json`, zukeJson);
    await FileTasks.writeText(`${dir}/build.ts`, buildTs);
    for (const command of ["import", "setup", "cache", "relock", "add"]) {
      const host = recordingHost();
      const code = await main([command, "--help"], host, defaultPrompter);
      assertEquals(code, 0, host.logs.join("\n"));
      assertStringIncludes(host.logs.join("\n"), `zuke ${command}`);
    }
    await assertUntouched(dir, { "zuke.json": zukeJson, "build.ts": buildTs });
  });
});

test("zuke import with an option it does not take fails before writing", async () => {
  await withTempCwd(async (dir) => {
    await plant(dir);
    const host = recordingHost();
    const code = await main(
      ["import", "--yes", "--dry-run"],
      host,
      defaultPrompter,
    );
    assertEquals(code, 1);
    assertStringIncludes(
      host.logs.join("\n"),
      "zuke import: unknown option --dry-run",
    );
    await assertUntouched(dir);
  });
});
