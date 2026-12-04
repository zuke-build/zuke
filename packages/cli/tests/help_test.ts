// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import { entryNames, withTempCwd } from "../../../tests/_temp.ts";
import {
  FakeHost,
  FakePrompter,
  noProjectProbe,
} from "../../../tests/support/cli/_fakes.ts";
import { FileTasks } from "@zuke/core";
import { defaultPrompter, main, parseImportFlags } from "../mod.ts";
import {
  asksForHelp,
  commandUsage,
  HELP,
  isOwnCommand,
  type OwnCommand,
  TAGLINE,
} from "../src/help.ts";
import { defaultHost, type SetupHost } from "../src/setup.ts";

/** Every command the CLI answers itself. */
const OWN: readonly OwnCommand[] = [
  "setup",
  "import",
  "doc",
  "upgrade",
  "add",
  "remove",
  "cache",
  "relock",
];

/** A project `zuke import` would happily import, and `setup` scaffold into. */
const PACKAGE_JSON = JSON.stringify({
  name: "app",
  private: true,
  scripts: { lint: "eslint ." },
});

/** The production host — real files — with its log captured. */
function capturing(lines: string[]): SetupHost {
  return { ...defaultHost, log: (message: string) => void lines.push(message) };
}

test("isOwnCommand names exactly the commands the CLI answers itself", () => {
  for (const command of OWN) assertEquals(isOwnCommand(command), true);
  for (const other of ["ci", "--help", "toString", "constructor", undefined]) {
    assertEquals(isOwnCommand(other), false, String(other));
  }
});

test("asksForHelp finds --help or -h anywhere in a command's arguments", () => {
  assertEquals(asksForHelp(["--help"]), true);
  assertEquals(asksForHelp(["-h"]), true);
  assertEquals(asksForHelp(["--dir", "app", "--help"]), true);
  assertEquals(asksForHelp([]), false);
  assertEquals(asksForHelp(["--helpful", "-hh", "help"]), false);
});

test("commandUsage shows the command's usage and its options", () => {
  const usage = commandUsage("import");
  assertEquals(usage.split("\n")[0], TAGLINE);
  assertStringIncludes(usage, "  zuke import [options]");
  assertStringIncludes(usage, "Import options:");
  assertStringIncludes(usage, "--from <source>");
  // Setup's own options are not import's.
  assertEquals(usage.includes("--launcher-name"), false);
  assertEquals(usage.includes("--sdk"), false);
  // A wrapped description continues under the first line, aligned.
  const upgrade = commandUsage("upgrade").split("\n");
  const first = upgrade.findIndex((line) =>
    line.startsWith("  zuke upgrade [<version>]")
  );
  const column = upgrade[first].indexOf("Reinstall");
  assertEquals(upgrade[first + 1].indexOf("(npm:"), column);
});

test("every command's usage row and options are in the top-level help", () => {
  for (const command of OWN) {
    for (const line of commandUsage(command).split("\n").slice(3)) {
      const row = line.replace(/^ {2}zuke /, "  ").trimEnd();
      if (row === "") continue;
      // The top-level rows are padded to their own block's width.
      const [label] = row.trim().split(/ {2,}/);
      assertStringIncludes(HELP, label, `${command}: ${label}`);
    }
  }
});

test("zuke <command> --help prints that command's usage, exits 0 and touches nothing", async () => {
  for (const command of OWN) {
    for (const flag of ["--help", "-h"]) {
      await withTempCwd(async (dir) => {
        await FileTasks.writeText(`${dir}/package.json`, PACKAGE_JSON);
        const lines: string[] = [];
        // `--yes` is what would otherwise make setup and import write without
        // asking: the help must win over it, wherever it stands.
        const code = await main(
          [command, "--yes", flag],
          capturing(lines),
          defaultPrompter,
          undefined,
          undefined,
          undefined,
          noProjectProbe,
        );
        const out = lines.join("\n");
        assertEquals(code, 0, out);
        assertStringIncludes(out, `Usage:\n  zuke ${command}`);
        assertEquals(await entryNames(dir), ["package.json"]);
        assertEquals(
          await FileTasks.readText(`${dir}/package.json`),
          PACKAGE_JSON,
        );
      });
    }
  }
});

test("zuke import --help leaves a real directory untouched", async () => {
  await withTempCwd(async (dir) => {
    await FileTasks.writeText(`${dir}/package.json`, PACKAGE_JSON);
    await FileTasks.writeText(`${dir}/.gitignore`, "dist/\n");
    const lines: string[] = [];
    const code = await main(
      ["import", "--help"],
      capturing(lines),
      defaultPrompter,
    );
    assertEquals(code, 0);
    const out = lines.join("\n");
    assertStringIncludes(out, "zuke import [options]");
    assertStringIncludes(out, "--from <source>");
    assertEquals(await entryNames(dir), [".gitignore", "package.json"]);
    assertEquals(await FileTasks.readText(`${dir}/.gitignore`), "dist/\n");
    assertEquals(
      await FileTasks.readText(`${dir}/package.json`),
      PACKAGE_JSON,
    );
  });
});

test("parseImportFlags refuses what import does not take", () => {
  const cases: [string[], string][] = [
    [["--nonsense"], "unknown option --nonsense"],
    [["--dry-run"], "unknown option --dry-run"],
    [["--yes=1"], "unknown option --yes=1"],
    [["app"], 'unexpected argument "app"'],
    // Setup's, not import's: taking them silently would ignore them.
    [["--sdk", "python"], "unknown option --sdk"],
    [["--launcher-name=go"], "unknown option --launcher-name=go"],
    [["--from"], "--from needs a value"],
    [["--from", "--yes"], "--from needs a value"],
    [["--from=make"], 'unknown --from "make"'],
    [["--from="], "--from needs a value"],
    [["--name", "--force"], "--name needs a value"],
    [["--dir="], "--dir needs a value"],
  ];
  for (const [args, message] of cases) {
    const error = assertThrows(() => parseImportFlags(args), Error, message);
    assertStringIncludes(error.message, "zuke import --help");
  }
  // A value may still start with `-` when it is given inline.
  assertEquals(parseImportFlags(["--name=-x"]).name, "-x");
});

test("main import refuses an unknown option before writing anything", async () => {
  for (const command of ["import", "setup"]) {
    const host = new FakeHost({ "package.json": PACKAGE_JSON });
    const code = await main(
      [command, "--yes", "--dry-run"],
      host,
      new FakePrompter(false),
    );
    assertEquals(code, 1);
    assertStringIncludes(
      host.logs.join("\n"),
      `zuke ${command}: unknown option --dry-run`,
    );
    assertEquals([...host.files.keys()], ["package.json"]);
  }
});
