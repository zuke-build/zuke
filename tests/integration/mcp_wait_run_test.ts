// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: an agent's view of a release that waits for an approval. A
 * `run:` tool whose run suspends at a `.waitsFor()` gate must say it has not
 * finished, and `wait_run` must block until the run is moved on elsewhere,
 * here by the real CLI's `zuke resume --signal`, as a person or a scheduler
 * would. Both through a real `Build`, a real state store and a real
 * `McpServer`.
 */

import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import {
  Build,
  defaultStateHost,
  externalSignal,
  FileSystemStateStore,
  target,
} from "../../packages/core/mod.ts";
import { McpServer } from "../../packages/core/src/mcp/server.ts";
import { runCli, withStateDir } from "./_harness.ts";

/** A release that waits for an approval before it ships. */
class Release extends Build {
  approval = target().description("Approval")
    .waitsFor((s) => s.on(externalSignal("approved")));
  ship = target().description("Ship").dependsOn(this.approval).executes(
    () => {},
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Call an MCP tool on `server`, returning its text and error flag. */
async function call(
  server: McpServer,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const result = isRecord(res) ? res.result : undefined;
  const content = isRecord(result) ? result.content : undefined;
  const first = Array.isArray(content) ? content[0] : undefined;
  if (!isRecord(result) || !isRecord(first) || typeof first.text !== "string") {
    throw new Error(`not a tool result: ${JSON.stringify(res)}`);
  }
  return { text: first.text, isError: result.isError === true };
}

test("a suspended release reads as unfinished, and wait_run returns once the CLI resumes it", async () => {
  await withStateDir(async (dir) => {
    const store = new FileSystemStateStore(dir, defaultStateHost);
    const server = new McpServer(new Release(), {
      allowRun: true,
      stateStore: store,
      // The run resolves its store from the server's environment reader.
      readEnv: (name) => name === "ZUKE_STATE_DIR" ? dir : undefined,
    });

    const started = await call(server, "run:ship", {});
    assertEquals(started.isError, false);
    assertEquals(started.text.includes("ship succeeded"), false);
    const runId = /run (\S+) is suspended/.exec(started.text)?.[1] ?? "";
    assertStringIncludes(started.text, `⏸ ship has not finished: run ${runId}`);

    const waited = call(server, "wait_run", { runId, timeoutSeconds: 60 });
    const resumed = await runCli(Release, [
      "resume",
      runId,
      "--signal",
      "approved",
    ]);
    assertEquals(resumed.code, 0, resumed.err);
    const body = JSON.parse((await waited).text);
    assertEquals(body, { runId, status: "succeeded", finished: true });
  });
});
