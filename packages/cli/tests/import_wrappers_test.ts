// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import { WRAPPERS, wrapperFor } from "../src/import_wrappers.ts";

test("wrapperFor maps a bare binary to its typed task", () => {
  const match = wrapperFor(["eslint", "src", "--max-warnings", "0"]);
  assertEquals(match?.row.object, "EslintTasks");
  assertEquals(match?.row.method, "lint");
  assertEquals(match?.rest, ["src", "--max-warnings", "0"]);
});

test("wrapperFor prefers the longest subcommand that matches", () => {
  assertEquals(wrapperFor(["tsc", "--build", "x"])?.row.method, "build");
  assertEquals(wrapperFor(["tsc", "--build", "x"])?.rest, ["x"]);
  // `--build` anywhere but first is an ordinary flag to `tsc`.
  assertEquals(wrapperFor(["tsc", "-p", "x", "--build"])?.row.method, "tsc");
  assertEquals(wrapperFor(["git", "push", "origin"])?.row.method, "push");
  // A git subcommand without a row still runs through the bare `git` task.
  assertEquals(wrapperFor(["git", "stash", "pop"])?.row.method, "run");
  assertEquals(wrapperFor(["git", "stash", "pop"])?.rest, ["stash", "pop"]);
});

test("wrapperFor leaves a command no task runs as-is to CmdTasks", () => {
  assertEquals(wrapperFor(["prettier", "--check", "."]), undefined);
  // Bare `vitest` watches; only `vitest run` is VitestTasks.run.
  assertEquals(wrapperFor(["vitest"]), undefined);
  assertEquals(wrapperFor(["vitest", "run"])?.row.method, "run");
  // `biome` needs its subcommand: the bare binary has no task of its own.
  assertEquals(wrapperFor(["biome"]), undefined);
});

test("WRAPPERS holds one row per binary and subcommand", () => {
  const keys = WRAPPERS.map((r) => [r.bin, ...r.sub].join(" "));
  assertEquals(new Set(keys).size, keys.length);
});
