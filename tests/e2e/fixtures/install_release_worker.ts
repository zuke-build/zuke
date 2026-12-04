// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * One installer of a shared binary, for install_release_e2e.ts: install the
 * release from a local file into `<dir>`, pinned to `<checksum>`, then check
 * the binary it was handed holds the release's bytes. Prints `ok`, or what
 * differed, and exits non-zero on a failure.
 *
 * Args: `<dir> <release path> <checksum>`.
 */

import { FileTasks, sha256Hex } from "../../../packages/core/mod.ts";
import { installRelease } from "../../../packages/core/src/install.ts";

const [dir, release, checksum] = Deno.args;
const bin = await installRelease({
  name: "tool",
  destDir: dir,
  url: () => "https://example.test/tool",
  checksum,
  download: async (_url, dest) => {
    await FileTasks.writeBytes(
      String(dest),
      await FileTasks.readBytes(release),
    );
  },
});
const got = await sha256Hex(await FileTasks.readBytes(String(bin)));
console.log(got === checksum ? "ok" : `wrong binary: ${got}`);
if (got !== checksum) Deno.exit(1);
