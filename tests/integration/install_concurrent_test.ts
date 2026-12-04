// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: installs of the same release or tree into one directory, at the
 * same time, all finish with a complete install, never delete the tree another
 * caller has already been handed, and leave no temporary file or tree beside
 * it.
 */

import { test } from "../_testing.ts";
import { treeArchive } from "../_tree_archive.ts";
import { assertEquals } from "../_assert.ts";
import { FileTasks } from "../../packages/core/mod.ts";
import {
  installRelease,
  installTree,
} from "../../packages/core/src/install.ts";
import { sha256Hex } from "../../packages/core/src/internal.ts";
import { withTemp } from "../_temp.ts";

test("two concurrent installRelease calls leave one valid binary", async () => {
  await withTemp(async (dir) => {
    const body = "#!/bin/sh\necho hi\n";
    const checksum = await sha256Hex(body);
    const install = () =>
      installRelease({
        name: "twice",
        destDir: dir,
        url: () => "https://example.test/twice",
        checksum,
        download: async (_url, dest) => {
          await FileTasks.writeText(String(dest), body);
        },
      });
    const [a, b] = await Promise.all([install(), install()]);
    assertEquals(String(a), String(b));
    assertEquals(await FileTasks.readText(String(a)), body);
    const left = (await FileTasks.readDirectory(dir)).map((e) => e.name);
    assertEquals(left.filter((n) => n.includes(".partial-")), []);
  });
});

test("installRelease moves its binary in and marks it only while holding the binary's lock", async () => {
  await withTemp(async (dir) => {
    const body = "#!/bin/sh\necho hi\n";
    // Another installer holds the lock, as it moves its binary in and marks it.
    await FileTasks.writeText(`${dir}/held.lock`, String(Date.now()));
    const installing = installRelease({
      name: "held",
      destDir: dir,
      platform: { os: "linux", arch: "x86_64" },
      url: () => "https://example.test/held",
      checksum: await sha256Hex(body),
      download: async (_url, dest) => {
        await FileTasks.writeText(String(dest), body);
      },
    });
    let finished = false;
    void installing.then(() => {
      finished = true;
    }, () => {});
    await new Promise((r) => setTimeout(r, 150));
    // Held off by the lock: nothing moved in, nothing returned.
    assertEquals(finished, false);
    assertEquals(await FileTasks.exists(`${dir}/held`), false);
    await FileTasks.remove(`${dir}/held.lock`);
    const bin = await installing;
    assertEquals(await FileTasks.readText(String(bin)), body);
    const left = (await FileTasks.readDirectory(dir)).map((e) => e.name).sort();
    assertEquals(left, ["held", "held.install.json"]);
  });
});

for (const pinned of [true, false]) {
  test(
    `concurrent installTree calls all succeed and never remove a returned tree (${
      pinned ? "pinned" : "no checksum"
    })`,
    async () => {
      const archive = await treeArchive();
      const checksum = pinned ? await sha256Hex(archive) : undefined;
      for (let round = 0; round < 5; round++) {
        await withTemp(async (dir) => {
          let missing = 0;
          const one = async (delayMs: number) => {
            const root = await installTree({
              name: "pkg",
              destDir: dir,
              archive: "tar.gz",
              strip: 1,
              bins: ["bin/tool"],
              url: () => "https://example.test/pkg.tar.gz",
              checksum,
              download: async (_url, dest) => {
                await new Promise((r) => setTimeout(r, delayMs));
                await FileTasks.writeBytes(String(dest), archive);
              },
            });
            // The caller uses its tree while later installers finish.
            for (let i = 0; i < 15; i++) {
              const tool = await FileTasks.exists(String(root("bin", "tool")));
              const lib = await FileTasks.exists(String(root("lib", "f59")));
              if (!tool || !lib) missing++;
              await new Promise((r) => setTimeout(r, 2));
            }
          };
          const results = await Promise.allSettled(
            [0, 1, 2, 3, 4, 5].map((i) => one(i * 3)),
          );
          assertEquals(
            results.filter((r) => r.status === "rejected").map((r) =>
              r.status === "rejected" ? String(r.reason) : ""
            ),
            [],
          );
          assertEquals(missing, 0);
          const left = (await FileTasks.readDirectory(dir)).map((e) => e.name);
          assertEquals(left, ["pkg"]);
        });
      }
    },
  );
}

test("installTree waits for the tree's lock, and keeps the valid tree published while it waited", async () => {
  const archive = await treeArchive();
  const checksum = await sha256Hex(archive);
  await withTemp(async (dir) => {
    // Another installer holds the lock, as it publishes its own tree.
    await FileTasks.writeText(`${dir}/pkg.lock`, String(Date.now()));
    const installing = installTree({
      name: "pkg",
      destDir: dir,
      archive: "tar.gz",
      strip: 1,
      bins: ["bin/tool"],
      url: () => "https://example.test/pkg.tar.gz",
      checksum,
      download: async (_url, dest) => {
        await FileTasks.writeBytes(String(dest), archive);
      },
    });
    let finished = false;
    void installing.then(() => {
      finished = true;
    }, () => {});
    await new Promise((r) => setTimeout(r, 150));
    // Held off by the lock: nothing published, nothing returned.
    assertEquals(finished, false);
    assertEquals(await FileTasks.exists(`${dir}/pkg`), false);
    await FileTasks.createDirectory(`${dir}/pkg/bin`);
    await FileTasks.writeText(`${dir}/pkg/bin/tool`, "winner");
    await FileTasks.writeText(
      `${dir}/pkg/.zuke-tree.json`,
      JSON.stringify({ checksum }),
    );
    await FileTasks.remove(`${dir}/pkg.lock`);
    const root = await installing;
    assertEquals(
      await FileTasks.readText(String(root("bin", "tool"))),
      "winner",
    );
    const left = (await FileTasks.readDirectory(dir)).map((e) => e.name);
    assertEquals(left, ["pkg"]);
  });
});
