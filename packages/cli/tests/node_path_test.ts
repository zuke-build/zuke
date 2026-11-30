// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import type { DenoHost } from "../src/deno_path.ts";
import { NODE_PIN } from "../src/node_pin.ts";
import {
  NODE_INSTALL_DOCS,
  nodeCandidates,
  nodeHomeRoot,
  NodeNotFoundError,
} from "../src/node_path.ts";

/** A {@link DenoHost} over `env`, on Windows when `windows`. */
function hostOf(env: Record<string, string>, windows = false): DenoHost {
  return {
    standalone: () => true,
    env: (name) => env[name],
    windows: () => windows,
  };
}

const release = `v${NODE_PIN.version}`;

test("nodeCandidates tries PATH, then the pinned Node zuke installs", () => {
  assertEquals(nodeCandidates(hostOf({ HOME: "/home/u" })), [
    "node",
    `/home/u/.zuke/node/${release}/bin/node`,
  ]);
  assertEquals(
    nodeCandidates(hostOf({ ZUKE_NODE_HOME: "/opt/node", HOME: "/home/u" })),
    ["node", `/opt/node/${release}/bin/node`],
  );
  const windows = nodeCandidates(
    hostOf({ USERPROFILE: "C:\\Users\\u" }, true),
  );
  assertEquals(windows[0], "node");
  assertStringIncludes(windows[1], release);
  assertEquals(windows[1].endsWith("node.exe"), true);
});

test("nodeCandidates is PATH alone when the environment names no absolute home", () => {
  assertEquals(nodeCandidates(hostOf({})), ["node"]);
  assertEquals(nodeCandidates(hostOf({ ZUKE_NODE_HOME: "relative" })), [
    "node",
  ]);
  assertEquals(nodeHomeRoot(hostOf({ HOME: "relative" })), undefined);
});

test("NodeNotFoundError names what it tried and how to get a Node", () => {
  const error = new NodeNotFoundError(["node", "/x/bin/node"]);
  assertEquals(error.name, "NodeNotFoundError");
  assertEquals(error.tried, ["node", "/x/bin/node"]);
  assertStringIncludes(error.message, "tried node, /x/bin/node");
  assertStringIncludes(
    error.message,
    `Install Node ${NODE_PIN.version.split(".")[0]} or newer`,
  );
  assertStringIncludes(error.message, NODE_INSTALL_DOCS);
  assertStringIncludes(error.message, "let it install Node");
  assertEquals(error.message.includes("./zuke"), false);
});
