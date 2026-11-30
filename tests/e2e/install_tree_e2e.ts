// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * End-to-end: real processes installing the same tree into one directory at
 * once, as two terminals or `zuke mcp` beside a CLI run do on a fresh machine.
 * Every process must finish with a complete tree, none may lose a file of the
 * tree it was handed while another publishes, and nothing temporary is left.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import { withTemp } from "../_temp.ts";
import { FileTasks, gzip, sha256Hex, tar } from "../../packages/core/mod.ts";
import { spawnFixture } from "./_harness.ts";

const FIXTURE = new URL("./fixtures/install_tree_worker.ts", import.meta.url);

/** A tool's tree under one top directory, as release archives ship it. */
async function treeArchive(): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const files = Array.from({ length: 60 }, (_, i) => ({
    name: `pkg-1.0/lib/f${i}`,
    data: encoder.encode(`file ${i}\n`),
  }));
  return await gzip(tar([
    { name: "pkg-1.0/bin/tool", data: encoder.encode("#!/bin/sh\n") },
    ...files,
  ]));
}

for (const pinned of [true, false]) {
  test(
    `processes installing one tree at once all get a complete tree (${
      pinned ? "pinned" : "no checksum"
    })`,
    async () => {
      await withTemp(async (dir) => {
        const archive = await treeArchive();
        await FileTasks.writeBytes(`${dir}/pkg.tar.gz`, archive);
        const checksum = pinned ? await sha256Hex(archive) : "-";
        const dest = `${dir}/tools`;
        await FileTasks.createDirectory(dest);
        const children = Array.from(
          { length: 6 },
          () =>
            spawnFixture(FIXTURE, [dest, `${dir}/pkg.tar.gz`, checksum], {}),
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
        const left = (await FileTasks.readDirectory(dest)).map((e) => e.name);
        assertEquals(left, ["pkg"]);
        // Whoever published last, the tree left behind is complete.
        assertEquals(await FileTasks.exists(`${dest}/pkg/bin/tool`), true);
        assertEquals(await FileTasks.exists(`${dest}/pkg/lib/f59`), true);
      });
    },
  );
}
