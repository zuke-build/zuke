// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The uv a Python build's worker needs, installed and run for real: a local
 * archive laid out like the pinned PyPI wheel goes through core's
 * `installRelease` with the options `uvReleaseOptions` builds, and the uv it
 * leaves is the one the worker lookup returns and runs, then reuses. Only the
 * download is local, so nothing reaches the network.
 */

import {
  FileTasks,
  hostPlatform,
  installRelease,
  ProcessTasks,
  RuntimeTasks,
  sha256Hex,
  zip,
} from "@zuke/core";
import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { withTemp } from "../_temp.ts";
import type { DenoHost } from "../../packages/cli/src/deno_path.ts";
import {
  uvReleaseOptions,
  type UvSetup,
} from "../../packages/cli/src/runtime_install.ts";
import { resolveWorkerProgram } from "../../packages/cli/src/uv_path.ts";
import { UV_PIN } from "../../packages/cli/src/uv_pin.ts";

test({
  name:
    "a missing uv is installed from a wheel-shaped archive, run, and reused on the next run",
  // The stand-in uv is a shell script, which Windows cannot run by path.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      const wheel = await zip([
        {
          name: `uv-${UV_PIN.version}.data/scripts/uv`,
          data: new TextEncoder().encode("#!/bin/sh\necho stand-in uv $1\n"),
        },
        {
          name: `uv-${UV_PIN.version}.dist-info/METADATA`,
          data: new TextEncoder().encode("Name: uv\n"),
        },
      ]);
      const checksum = await sha256Hex(wheel);
      const downloads: string[] = [];
      const notices: string[] = [];
      const setup: UvSetup = {
        interactive: () => false,
        confirm: () => false,
        notice: (line) => void notices.push(line),
        installUv: async (home) => {
          await installRelease({
            ...uvReleaseOptions(home, hostPlatform()),
            // The wheel is the fixture above, so its digest stands in for
            // the pin's; everything else is what the real install uses.
            checksum,
            download: async (url, dest) => {
              downloads.push(url);
              await FileTasks.writeBytes(String(dest), wheel);
            },
          });
        },
      };
      const host: DenoHost = {
        standalone: () => true,
        env: (name) => ({ ZUKE_UV_HOME: `${dir}/uv-home`, HOME: dir })[name],
        windows: () => false,
      };
      const machine = {
        host,
        onPath: () => Promise.resolve(false),
        exists: (path: string) => FileTasks.exists(path),
        setup,
      };

      const first = await resolveWorkerProgram("uv", machine);
      assertEquals(first, `${dir}/uv-home/v${UV_PIN.version}/uv`);
      assertEquals(downloads.length, 1);
      assertEquals(notices.length, 1);
      assertStringIncludes(notices[0], `uv ${UV_PIN.version}`);
      const { stdout } = await ProcessTasks.run(
        first,
        (s) => s.args("--version").stdout("piped"),
      );
      assertStringIncludes(
        new TextDecoder().decode(stdout),
        "stand-in uv --version",
      );

      // The next run finds the uv it installed and downloads nothing.
      assertEquals(await resolveWorkerProgram("uv", machine), first);
      assertEquals(downloads.length, 1);
      assertEquals(notices.length, 1);
    }, { prefix: "zuke-uv-install-" });
  },
});
