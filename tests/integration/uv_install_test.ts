// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The uv a Python build's worker needs, installed and run for real: a local
 * archive laid out like the pinned PyPI wheel goes through core's
 * `installRelease` with the options `uvReleaseOptions` builds, and the uv it
 * leaves is the one the engine starts its worker with, through the CLI's
 * lookup, on this run and, without a download, the next. Only the
 * download is local, so nothing reaches the network.
 */

import {
  EnvTasks,
  FileTasks,
  hostPlatform,
  installRelease,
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
import { WorkerHost } from "../../packages/engine/src/host.ts";
import { WORKER_COMMAND } from "../_conformance.ts";

/** `value` quoted for a POSIX shell. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

test({
  name:
    "a missing uv is installed from a wheel-shaped archive, starts the worker through the engine, and is reused",
  // The stand-in uv is a shell script, which Windows cannot run by path.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      // The stand-in uv ignores `run build.py` and starts the fake worker, so
      // the engine's handshake runs against what the install left behind.
      const worker = WORKER_COMMAND.map(shellQuote).join(" ");
      const wheel = await zip([
        {
          name: `uv-${UV_PIN.version}.data/scripts/uv`,
          data: new TextEncoder().encode(`#!/bin/sh\nexec ${worker}\n`),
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
      const env: Record<string, string> = {
        ZUKE_UV_HOME: `${dir}/uv-home`,
        HOME: dir,
      };
      const host: DenoHost = {
        standalone: () => true,
        env: (name) => env[name],
        windows: () => false,
      };
      const machine = {
        host,
        onPath: () => Promise.resolve(false),
        exists: (path: string) => FileTasks.exists(path),
        setup,
      };
      const start = async () => {
        EnvTasks.set(
          "ZUKE_FAKE_PLAN",
          JSON.stringify({ name: "UvBuild", targets: [{ name: "x" }] }),
        );
        EnvTasks.delete("ZUKE_FAKE_BAD_TOKEN");
        const workerHost = await WorkerHost.start({
          command: ["uv", "run", "build.py"],
          cwd: RuntimeTasks.cwd(),
          resolveProgram: (word) => resolveWorkerProgram(word, machine),
        });
        try {
          assertEquals((await workerHost.describe()).name, "UvBuild");
        } finally {
          await workerHost.finish(0);
        }
      };

      await start();
      assertEquals(downloads.length, 1);
      assertEquals(notices.length, 1);
      assertStringIncludes(notices[0], `uv ${UV_PIN.version}`);
      assertEquals(
        await FileTasks.exists(`${dir}/uv-home/v${UV_PIN.version}/uv`),
        true,
      );

      // The next run starts its worker with the uv it installed, and
      // downloads nothing.
      await start();
      assertEquals(downloads.length, 1);
      assertEquals(notices.length, 1);
    }, { prefix: "zuke-uv-install-" });
  },
});
