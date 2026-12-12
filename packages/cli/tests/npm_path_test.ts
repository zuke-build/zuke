// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { FileTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import { capture } from "../../../tests/_console.ts";
import { withEnv } from "../../../tests/_env.ts";
import { withTemp } from "../../../tests/_temp.ts";
import type { DenoHost } from "../src/deno_path.ts";
import { npmCandidates, runNpm } from "../src/npm_path.ts";

/** A {@link DenoHost} over no environment, on Windows when `windows`. */
function hostOf(windows: boolean): DenoHost {
  return {
    standalone: () => true,
    env: () => undefined,
    windows: () => windows,
  };
}

test("npmCandidates tries the npm beside the build's Node, then PATH", () => {
  assertEquals(npmCandidates("/n/bin/node", hostOf(false)), [
    "/n/bin/npm",
    "npm",
  ]);
  const windows = npmCandidates("C:/n/node.exe", hostOf(true));
  assertEquals(windows.length, 2);
  assertEquals(windows[0].endsWith("npm.cmd"), true, windows[0]);
});

/** Write a shell script that stands in for npm. */
async function script(path: string, body: string): Promise<void> {
  await FileTasks.writeText(path, `#!/bin/sh\n${body}\n`, (s) => s.mode(0o755));
}

test({
  name:
    "runNpm runs the Node's own npm with that Node first on PATH, its output on stderr when quiet",
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.createDirectory(`${dir}/bin`);
      await script(
        `${dir}/bin/npm`,
        `echo "added 3 packages"; echo; echo "$PATH" > path.txt; exit 3`,
      );
      const { code, out, err } = await capture(() =>
        runNpm(
          ["ci"],
          dir,
          { node: `${dir}/bin/node`, quiet: true },
          async (child) => (await child.status).code,
        )
      );
      assertEquals(code, 3);
      assertEquals(out, []);
      assertEquals(err, ["added 3 packages"]);
      const path = await FileTasks.readText(`${dir}/path.txt`);
      assertEquals(path.split(":")[0], `${dir}/bin`);
    });
  },
});

test({
  name:
    "runNpm falls back to the npm on PATH, and names both when there is neither",
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.createDirectory(`${dir}/other`);
      const run = () =>
        runNpm(
          ["ci"],
          dir,
          { node: `${dir}/bin/node`, quiet: false },
          async (child) => (await child.status).code,
        );
      await withEnv({ PATH: `${dir}/other` }, async () => {
        const error = await assertRejects(run);
        assertStringIncludes(String(error), `${dir}/bin/npm, npm`);
        await script(`${dir}/other/npm`, "exit 6");
        assertEquals(await run(), 6);
      });
    });
  },
});
