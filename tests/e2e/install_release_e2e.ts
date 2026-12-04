// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * End-to-end: real processes installing the same release binary into one
 * directory at once, as two terminals or `zuke mcp` beside a CLI run do on a
 * fresh machine. On Windows a rename onto a binary another process has just
 * placed, and is reading for its marker, is refused; every process must still
 * finish with the verified binary, and nothing temporary is left.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import { withTemp } from "../_temp.ts";
import { FileTasks, sha256Hex } from "../../packages/core/mod.ts";
import { spawnFixture } from "./_harness.ts";

const FIXTURE = new URL(
  "./fixtures/install_release_worker.ts",
  import.meta.url,
);

test("processes installing one release at once all get the verified binary", async () => {
  await withTemp(async (dir) => {
    // Large enough that hashing it for the marker takes a moment, which is
    // the window another process's rename used to land in.
    const release = new Uint8Array(4 * 1024 * 1024).map((_, i) => i % 251);
    await FileTasks.writeBytes(`${dir}/release`, release);
    const checksum = await sha256Hex(release);
    const dest = `${dir}/tools`;
    await FileTasks.createDirectory(dest);
    const children = Array.from(
      { length: 6 },
      () => spawnFixture(FIXTURE, [dest, `${dir}/release`, checksum], {}),
    );
    const runs = await Promise.all(children.map((child) => child.output()));
    const decoder = new TextDecoder();
    for (const run of runs) {
      assertEquals(
        decoder.decode(run.stdout).trim(),
        "ok",
        decoder.decode(run.stderr),
      );
      assertEquals(run.code, 0);
    }
    // One binary and its marker: no partial file and no lock left behind.
    const left = (await FileTasks.readDirectory(dest)).map((e) => e.name)
      .sort();
    const name = left[0] ?? "";
    assertEquals(left, [name, `${name}.install.json`]);
    assertEquals(name === "tool" || name === "tool.exe", true, name);
  });
});
