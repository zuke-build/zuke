// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertThrows } from "../../../tests/_assert.ts";
import { systemProgram } from "../src/windows_system.ts";

/** `cmd.exe`, as a batch file is run with. */
const commandPrompt = (env: Readonly<Record<string, string | undefined>>) =>
  systemProgram(env, "cmd.exe", "run a batch file");

test("a system program is named by its full path under the system directory", () => {
  assertEquals(
    systemProgram({ SystemRoot: "C:\\Windows" }, "taskkill.exe", "end a tree"),
    "C:\\Windows\\System32\\taskkill.exe",
  );
  assertThrows(
    () => systemProgram({}, "taskkill.exe", "end a tree"),
    Error,
    "Refusing to end a tree: the SystemRoot variable does not name a directory by its full path, so taskkill.exe cannot be named by its own.",
  );
});

test("cmd.exe is named by its full path under the system directory", () => {
  assertEquals(
    commandPrompt({ SystemRoot: "C:\\Windows" }),
    "C:\\Windows\\System32\\cmd.exe",
  );
  // Whatever the case of the name, and with a trailing separator.
  assertEquals(
    commandPrompt({ SYSTEMROOT: "D:\\Win NT\\" }),
    "D:\\Win NT\\System32\\cmd.exe",
  );
  // Never by name alone, and never relative to anything.
  for (
    const env of [
      {},
      { SystemRoot: "" },
      { SystemRoot: undefined, ComSpec: "cmd.exe" },
      { SystemRoot: "Windows" },
      { SystemRoot: "/" },
      { SystemRoot: "\\\\server\\share" },
      { SystemRoot: "C:\\%EVIL%" },
      { SystemRoot: 'C:\\a"b' },
    ]
  ) {
    assertThrows(() => commandPrompt(env));
  }
});
