// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: two installs of the same pinned release into one directory, at
 * the same time, both finish with a working binary and one final file, and no
 * temporary file is left beside it.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import { FileTasks } from "../../packages/core/mod.ts";
import { installRelease } from "../../packages/core/src/install.ts";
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
