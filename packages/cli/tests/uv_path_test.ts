// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import { type AbsolutePath, FileTasks, RuntimeTasks } from "@zuke/core";
import { withTemp } from "../../../tests/_temp.ts";
import type { DenoHost } from "../src/deno_path.ts";
import type { UvSetup } from "../src/runtime_install.ts";
import {
  defaultWorkerProgramHost,
  resolveWorkerProgram,
  UV_INSTALL_DOCS,
  UvNotFoundError,
  type WorkerProgramHost,
} from "../src/uv_path.ts";
import { UV_PIN } from "../src/uv_pin.ts";

const PINNED = `/home/u/.zuke/uv/v${UV_PIN.version}/uv`;

/** A {@link DenoHost} over `env`, on Windows when `windows`. */
function hostOf(env: Record<string, string>, windows = false): DenoHost {
  return {
    standalone: () => true,
    env: (name) => env[name],
    windows: () => windows,
  };
}

/** A machine where uv is on `PATH` when `onPath`, and `files` exist. */
function machine(
  options: {
    onPath?: boolean;
    files?: string[];
    yes?: boolean;
    env?: Record<string, string>;
  },
): WorkerProgramHost & { installs: string[]; asked: string[] } {
  const installs: string[] = [];
  const asked: string[] = [];
  const setup: UvSetup = {
    interactive: () => true,
    confirm: (question) => {
      asked.push(question);
      return options.yes ?? true;
    },
    notice: () => {},
    installUv: (home: AbsolutePath) => {
      installs.push(home.path);
      return Promise.resolve();
    },
  };
  return {
    installs,
    asked,
    host: hostOf(options.env ?? { HOME: "/home/u" }),
    onPath: () => Promise.resolve(options.onPath ?? false),
    exists: (path) => Promise.resolve((options.files ?? []).includes(path)),
    setup,
  };
}

test("a worker program other than uv is started as zuke.json names it", async () => {
  const m = machine({});
  assertEquals(await resolveWorkerProgram("python", m), "python");
  assertEquals(m.asked, []);
  assertEquals(m.installs, []);
});

test("uv on PATH is used as it is, without asking", async () => {
  const m = machine({ onPath: true, files: [PINNED] });
  assertEquals(await resolveWorkerProgram("uv", m), "uv");
  assertEquals(m.asked, []);
});

test("with no uv on PATH, the pinned uv zuke installed before is used", async () => {
  const m = machine({ files: [PINNED] });
  assertEquals(await resolveWorkerProgram("uv", m), PINNED);
  assertEquals(m.installs, []);
});

test("with no uv anywhere, the pinned uv is installed after asking, and used", async () => {
  const m = machine({});
  assertEquals(await resolveWorkerProgram("uv", m), PINNED);
  assertEquals(m.installs, [`/home/u/.zuke/uv/v${UV_PIN.version}`]);
  assertEquals(m.asked.length, 1);
});

test("a declined uv install names what was tried and how to get uv", async () => {
  const m = machine({ yes: false });
  const error = await assertRejects(
    () => resolveWorkerProgram("uv", m),
    UvNotFoundError,
  );
  assertEquals(error instanceof UvNotFoundError ? error.tried : [], [
    "uv",
    PINNED,
  ]);
  assertStringIncludes(error.message, UV_INSTALL_DOCS);
  assertStringIncludes(error.message, `install uv ${UV_PIN.version}`);
  // A Python user is told about their own stack only.
  assertEquals(/deno|node/i.test(error.message), false);
  assertEquals(m.installs, []);
});

test("with no home to install into, only PATH was tried", async () => {
  const m = machine({ env: {} });
  const error = await assertRejects(
    () => resolveWorkerProgram("uv", m),
    UvNotFoundError,
  );
  assertEquals(error instanceof UvNotFoundError ? error.tried : [], ["uv"]);
});

test({
  name: "the real PATH probe does not count a uv whose --version fails",
  // The stand-in is a shell script, which Windows cannot run by path.
  ignore: RuntimeTasks.os() === "windows",
  fn: async () => {
    await withTemp(async (dir) => {
      await FileTasks.writeText(
        `${dir}/broken`,
        "#!/bin/sh\nexit 3\n",
        (s) => s.mode(0o755),
      );
      await FileTasks.writeText(`${dir}/plain`, "not a program\n");
      assertEquals(
        await defaultWorkerProgramHost.onPath(`${dir}/broken`),
        false,
      );
      assertEquals(
        await defaultWorkerProgramHost.onPath(`${dir}/plain`),
        false,
      );
    }, { prefix: "zuke-uv-path-" });
  },
});

test("the real PATH probe finds the running runtime and not a missing program", async () => {
  assertEquals(
    await defaultWorkerProgramHost.onPath(RuntimeTasks.execPath()),
    true,
  );
  assertEquals(
    await defaultWorkerProgramHost.onPath("zuke-no-such-program-for-a-test"),
    false,
  );
});
