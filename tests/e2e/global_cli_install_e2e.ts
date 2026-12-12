// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * End-to-end: the global `zuke` in a Node project, as a real process with a
 * fake `node` and a fake `npm` on `PATH`. It must do what the project's
 * `./zuke` launcher does before a build, and share its install lock and marker:
 * started together they install once, stdout carries the build's output alone,
 * and a `zuke` that is told to stop while npm runs leaves no lock behind.
 */

import {
  type ChildProcess,
  FileTasks,
  ProcessTasks,
  RuntimeTasks,
} from "@zuke/core";
import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { withTemp } from "../_temp.ts";
import { nodeLauncherBash } from "../../packages/cli/src/node_launcher.ts";
import { NODE_PIN } from "../../packages/cli/src/node_pin.ts";

const CLI = new URL("../../packages/cli/mod.ts", import.meta.url).pathname;
const ignore = RuntimeTasks.os() === "windows";

/** Writes an executable shell script. */
async function script(path: string, body: string): Promise<void> {
  await FileTasks.writeText(path, `#!/bin/sh\n${body}\n`, (s) => s.mode(0o755));
}

/**
 * A fresh clone of a Node project in `dir`, whose npm says so on stdout, logs
 * itself and then runs `npm`. Returns what starts the CLI and the launcher.
 */
async function project(dir: string, npm: string) {
  // As the programs report it: macOS's temporary directory is behind a link.
  const root = await FileTasks.realPath(dir);
  const bin = `${root}/bin`;
  const cwd = `${root}/project`;
  const log = `${root}/log`;
  await FileTasks.createDirectory(bin);
  await FileTasks.createDirectory(cwd);
  await script(
    `${bin}/node`,
    `[ "$1" = --version ] && { echo v${NODE_PIN.version}; exit 0; }\n` +
      `echo "node $*" >> "${log}"; echo '{"targets":[]}'`,
  );
  await script(
    `${bin}/npm`,
    `echo "npm $*" >> "${log}"; echo "added 1 package"\n${npm}`,
  );
  await FileTasks.writeText(
    `${cwd}/zuke.json`,
    '{ "name": "N", "build": "build.ts", "runtime": "node" }\n',
  );
  await FileTasks.writeText(`${cwd}/build.ts`, "");
  await FileTasks.writeText(`${cwd}/package.json`, "{}");
  await FileTasks.writeText(`${cwd}/package-lock.json`, "{}");
  await FileTasks.writeText(
    `${cwd}/zuke`,
    nodeLauncherBash({ buildFile: "build.ts" }),
    (s) => s.mode(0o755),
  );
  const start = (program: string, args: string[]) =>
    ProcessTasks.spawn(
      program,
      (s) =>
        s.args(...args, "--list", "--json").cwd(cwd)
          .env("PATH", `${bin}:/usr/bin:/bin`)
          .env("ZUKE_NODE_HOME", `${root}/none`)
          .stdin("null").stdout("piped").stderr("piped"),
    );
  return {
    lock: `${cwd}/.zuke/install.lock`,
    marker: `${cwd}/node_modules/.zuke-installed`,
    cli: () => start(RuntimeTasks.execPath(), ["run", "-A", CLI]),
    launcher: () => start(`${cwd}/zuke`, []),
    ran: async () =>
      await FileTasks.exists(log)
        ? (await FileTasks.readText(log)).trim().split("\n")
        : [""],
  };
}

/** A finished process's exit code and output. */
async function ended(child: ChildProcess) {
  const [{ code }, stdout, stderr] = await Promise.all([
    child.status,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

for (const other of ["cli", "launcher"] as const) {
  test({
    name:
      `a zuke and a second one, the ${other}, started at once in a fresh clone install once and print only the build's stdout`,
    ignore,
    fn: async () => {
      await withTemp(async (dir) => {
        // Slow enough that the second arrives while the first installs.
        const p = await project(dir, "sleep 2");
        const runs = await Promise.all([ended(p.cli()), ended(p[other]())]);
        for (const { code, stdout, stderr } of runs) {
          assertEquals(code, 0, stderr);
          assertEquals(stdout, '{"targets":[]}\n');
        }
        assertStringIncludes(
          runs.map((r) => r.stderr).join(""),
          "added 1 package",
        );
        assertEquals(await p.ran(), [
          "npm ci --ignore-scripts",
          "node build.ts --list --json",
          "node build.ts --list --json",
        ]);
        assertEquals(await FileTasks.exists(p.lock), false);
      }, { prefix: "zuke-cli-install-" });
    },
  });
}

for (const signal of ["SIGTERM", "SIGHUP"] as const) {
  test({
    name:
      `a zuke sent ${signal} while npm installs stops it, runs no build, and releases the lock`,
    ignore,
    fn: async () => {
      await withTemp(async (dir) => {
        const p = await project(dir, "exec sleep 30");
        const run = p.cli();
        while ((await p.ran())[0] === "") {
          await new Promise((r) => setTimeout(r, 50));
        }
        run.kill(signal);
        const { code } = await ended(run);
        assertEquals(code === 0, false);
        assertEquals(await p.ran(), ["npm ci --ignore-scripts"]);
        assertEquals(await FileTasks.exists(p.lock), false);
        assertEquals(await FileTasks.exists(p.marker), false);
      }, { prefix: "zuke-cli-install-" });
    },
  });
}

test({
  name:
    "a zuke told to stop just as npm finishes runs no build, and reports the signal",
  ignore,
  fn: async () => {
    await withTemp(async (dir) => {
      const p = await project(dir, "kill -TERM $PPID; exit 0");
      const { code, stderr } = await ended(p.cli());
      assertEquals(code, 143, stderr);
      assertEquals(await p.ran(), ["npm ci --ignore-scripts"]);
      assertEquals(await FileTasks.exists(p.lock), false);
    }, { prefix: "zuke-cli-install-" });
  },
});
