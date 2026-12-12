// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * End-to-end: the global `zuke` in a Node project, as a real process with a
 * fake `node` and a fake `npm` on `PATH`. It must do what the project's
 * `./zuke` launcher does before a build, and share its install lock and marker:
 * started together they install once, stdout carries the build's output alone,
 * and a `zuke` that is told to stop while npm runs leaves no lock behind.
 */

import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { withTemp } from "../_temp.ts";
import { nodeLauncherBash } from "../../packages/cli/src/node_launcher.ts";
import { NODE_PIN } from "../../packages/cli/src/node_pin.ts";

const CLI = new URL("../../packages/cli/mod.ts", import.meta.url).pathname;
const ignore = Deno.build.os === "windows";

/** Writes an executable shell script. */
async function script(path: string, body: string): Promise<void> {
  await Deno.writeTextFile(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

/**
 * A fresh clone of a Node project in `dir`, whose npm says so on stdout, logs
 * itself and then runs `npm`. Returns what starts the CLI and the launcher.
 */
async function project(dir: string, npm: string) {
  // As the programs report it: macOS's temporary directory is behind a link.
  const root = await Deno.realPath(dir);
  const bin = `${root}/bin`;
  const cwd = `${root}/project`;
  const log = `${root}/log`;
  await Deno.mkdir(bin);
  await Deno.mkdir(cwd);
  await script(
    `${bin}/node`,
    `[ "$1" = --version ] && { echo v${NODE_PIN.version}; exit 0; }\n` +
      `echo "node $*" >> "${log}"; echo '{"targets":[]}'`,
  );
  await script(
    `${bin}/npm`,
    `echo "npm $*" >> "${log}"; echo "added 1 package"\n${npm}`,
  );
  await Deno.writeTextFile(
    `${cwd}/zuke.json`,
    '{ "name": "N", "build": "build.ts", "runtime": "node" }\n',
  );
  await Deno.writeTextFile(`${cwd}/build.ts`, "");
  await Deno.writeTextFile(`${cwd}/package.json`, "{}");
  await Deno.writeTextFile(`${cwd}/package-lock.json`, "{}");
  await Deno.writeTextFile(
    `${cwd}/zuke`,
    nodeLauncherBash({ buildFile: "build.ts" }),
    { mode: 0o755 },
  );
  const start = (program: string, args: string[]) =>
    new Deno.Command(program, {
      args: [...args, "--list", "--json"],
      cwd,
      env: { PATH: `${bin}:/usr/bin:/bin`, ZUKE_NODE_HOME: `${root}/none` },
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
  return {
    lock: `${cwd}/.zuke/install.lock`,
    marker: `${cwd}/node_modules/.zuke-installed`,
    cli: () => start(Deno.execPath(), ["run", "-A", CLI]),
    launcher: () => start(`${cwd}/zuke`, []),
    ran: async () =>
      (await Deno.readTextFile(log).catch(() => "")).trim().split("\n"),
  };
}

/** Whether there is anything at `path`. */
function exists(path: string): Promise<boolean> {
  return Deno.lstat(path).then(() => true, () => false);
}

/** A finished process's exit code and output. */
async function ended(child: Deno.ChildProcess) {
  const { code, stdout, stderr } = await child.output();
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  return { code, stdout: text(stdout), stderr: text(stderr) };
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
        assertEquals(await exists(p.lock), false);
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
        assertEquals(await exists(p.lock), false);
        assertEquals(await exists(p.marker), false);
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
      assertEquals(await exists(p.lock), false);
    }, { prefix: "zuke-cli-install-" });
  },
});
