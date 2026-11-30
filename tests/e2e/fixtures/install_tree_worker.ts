// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * One installer of a shared tree, for install_tree_e2e.ts: install the tree
 * from a local archive into `<dir>`. With a checksum, it then keeps reading
 * the files of the tree it was handed while other processes install the same
 * tree, since a valid pinned tree is never replaced. Prints `ok`, or `missing`
 * the first time a file is gone, and exits non-zero on a failure.
 *
 * Args: `<dir> <archive path> <checksum or "-">`.
 */

import { FileTasks } from "../../../packages/core/mod.ts";
import { installTree } from "../../../packages/core/src/install.ts";

const [dir, archive, checksum] = Deno.args;
const root = await installTree({
  name: "pkg",
  destDir: dir,
  archive: "tar.gz",
  strip: 1,
  bins: ["bin/tool"],
  url: () => "https://example.test/pkg.tar.gz",
  checksum: checksum === "-" ? undefined : checksum,
  download: async (_url, dest) => {
    await FileTasks.writeBytes(
      String(dest),
      await FileTasks.readBytes(archive),
    );
  },
});
// Without a checksum nothing vouches for a tree, so a later install replaces
// it, and a reader can miss it for the instant of that swap.
const watches = checksum === "-" ? 0 : 50;
for (let i = 0; i < watches; i++) {
  const tool = await FileTasks.exists(String(root("bin", "tool")));
  const lib = await FileTasks.exists(String(root("lib", "f59")));
  if (!tool || !lib) {
    console.log("missing");
    Deno.exit(1);
  }
  await new Promise((r) => setTimeout(r, 5));
}
console.log("ok");
