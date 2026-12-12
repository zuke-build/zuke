// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { FileTasks, RuntimeTasks } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "../../../tests/_assert.ts";
import { withTemp } from "../../../tests/_temp.ts";
import { type DenoHost, pathWithDeno } from "../src/deno_path.ts";
import { NODE_PIN } from "../src/node_pin.ts";
import {
  MIN_NODE_MAJOR,
  NODE_INSTALL_DOCS,
  nodeHomeRoot,
  NodeNotFoundError,
  nodeOnPath,
  nodeReleaseVersion,
  resolveNode,
} from "../src/node_path.ts";

/** A {@link DenoHost} over `env`, on Windows when `windows`. */
function hostOf(env: Record<string, string>, windows = false): DenoHost {
  return {
    standalone: () => true,
    env: (name) => env[name],
    windows: () => windows,
  };
}

/** Write a stand-in `node` in `dir` that reports `version`, or fails to. */
async function node(dir: string, version?: string): Promise<string> {
  await FileTasks.createDirectory(dir);
  await FileTasks.writeText(
    `${dir}/node`,
    version === undefined
      ? "#!/bin/sh\nexit 1\n"
      : `#!/bin/sh\necho ${version}\n`,
    (s) => s.mode(0o755),
  );
  return `${dir}/node`;
}

/** Refuse to install, so the not-found error is what a test sees. */
const declined = (notFound: Error) => Promise.reject(notFound);

// The stand-in Node is a shell script, which Windows cannot run by path.
const ignore = RuntimeTasks.os() === "windows";

test({
  name:
    "nodeOnPath is the first node that could run, skipping entries that name no absolute directory",
  ignore,
  fn: async () => {
    await withTemp(async (dir) => {
      const first = await node(`${dir}/first`);
      await node(`${dir}/second`);
      // A file that is no program, and a directory of that name.
      await FileTasks.createDirectory(`${dir}/plain`);
      await FileTasks.writeText(`${dir}/plain/node`, "");
      await FileTasks.createDirectory(`${dir}/folder/node`);
      const on = (path: string) => nodeOnPath(hostOf({ PATH: path }));
      assertEquals(
        await on(
          `:.:bin:${dir}/none:${dir}/plain:${dir}/folder:${dir}/first:${dir}/second`,
        ),
        first,
      );
      assertEquals(await on(`${dir}/plain`), undefined);
      assertEquals(await nodeOnPath(hostOf({})), undefined);
    });
  },
});

test("nodeOnPath on Windows looks for node.exe, in a quoted entry too", async () => {
  await withTemp(async (dir) => {
    await FileTasks.writeText(`${dir}/node.exe`, "", (s) => s.mode(0o755));
    const found = await nodeOnPath(
      hostOf({ PATH: `C:/none;"${dir}"` }, true),
    );
    assertEquals(found?.endsWith("node.exe"), true);
  });
});

test({
  name:
    "resolveNode takes the node on PATH only when it is new enough, then the one zuke keeps, then installs",
  ignore,
  fn: async () => {
    await withTemp(async (dir) => {
      const home = `${dir}/home`;
      const env = (path: string, more: Record<string, string> = {}) =>
        hostOf({ PATH: path, ZUKE_NODE_HOME: home, ...more });
      const current = await node(`${dir}/current`, `v${MIN_NODE_MAJOR}.0.0`);
      const newer = await node(`${dir}/newer`, "v127.1.0");
      const old = await node(`${dir}/old`, `v${MIN_NODE_MAJOR - 1}.9.1`);
      const shim = await node(`${dir}/shim`);
      const installs = () => Promise.resolve("/installed/node");
      assertEquals(
        await resolveNode(dir, declined, env(`${dir}/current`)),
        current,
      );
      assertEquals(
        await resolveNode(dir, declined, env(`${dir}/newer`)),
        newer,
      );
      for (const path of [`${dir}/old`, `${dir}/shim`, `${dir}/none`]) {
        assertEquals(
          await resolveNode(dir, installs, env(path)),
          "/installed/node",
        );
      }
      const tooOld = await assertRejects(() =>
        resolveNode(dir, declined, env(`${dir}/old`))
      );
      assertStringIncludes(
        String(tooOld),
        `${old} (Node ${MIN_NODE_MAJOR - 1}.9.1)`,
      );
      const silent = await assertRejects(() =>
        resolveNode(dir, declined, env(`${dir}/shim`))
      );
      assertStringIncludes(String(silent), `${shim} (reports no version)`);
      const kept = await node(`${home}/v${NODE_PIN.version}/bin`);
      assertEquals(await resolveNode(dir, declined, env(`${dir}/old`)), kept);
      // NODE_VERSION names another release to keep.
      const other = await node(`${home}/v126.0.1/bin`);
      assertEquals(
        await resolveNode(
          dir,
          declined,
          env(`${dir}/old`, { NODE_VERSION: "v126.0.1" }),
        ),
        other,
      );
      // Its directory goes first on the build's PATH, so npm is that Node's.
      assertEquals(
        pathWithDeno(current, hostOf({ PATH: "/usr/bin" })).PATH,
        `${dir}/current:/usr/bin`,
      );
    });
  },
});

test("resolveNode has only PATH to look on when the environment names no absolute home", async () => {
  assertEquals(nodeHomeRoot(hostOf({ HOME: "relative" })), undefined);
  for (const host of [hostOf({}), hostOf({ ZUKE_NODE_HOME: "relative" })]) {
    const error = await assertRejects(
      () => resolveNode("/", declined, host),
      NodeNotFoundError,
    );
    assertStringIncludes(error.message, "tried node on PATH. Install");
  }
});

test("nodeReleaseVersion is the pin, or the one exact release NODE_VERSION names", () => {
  const named = (value: string) =>
    nodeReleaseVersion(hostOf({ NODE_VERSION: value }));
  assertEquals(nodeReleaseVersion(hostOf({})), NODE_PIN.version);
  assertEquals(named(""), NODE_PIN.version);
  assertEquals(named("v27.1.2"), "27.1.2");
  assertEquals(named("27.0.0-rc.1"), "27.0.0-rc.1");
  for (const bad of ["27", "latest", "lts/*", "1.2.3/../../x", "../1.2.3"]) {
    assertThrows(() => named(bad), Error, `NODE_VERSION=${bad}`);
  }
});

test("NodeNotFoundError names what it tried and how to get a Node", () => {
  const error = new NodeNotFoundError(["node on PATH", "/x/bin/node"]);
  assertEquals(error.name, "NodeNotFoundError");
  assertEquals(error.tried, ["node on PATH", "/x/bin/node"]);
  assertStringIncludes(error.message, "tried node on PATH, /x/bin/node");
  assertStringIncludes(
    error.message,
    `Install Node ${MIN_NODE_MAJOR} or newer`,
  );
  assertStringIncludes(error.message, NODE_INSTALL_DOCS);
  assertStringIncludes(error.message, "let it install Node");
  assertEquals(error.message.includes("./zuke"), false);
});
