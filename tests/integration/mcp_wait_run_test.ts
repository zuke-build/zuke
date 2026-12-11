// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: an agent's view of a release that waits for an approval. A
 * `run:` tool whose run suspends at a `.waitsFor()` gate must say it has not
 * finished, and `wait_run` must block until the run is moved on elsewhere,
 * here by the real CLI's `zuke resume --signal`, as a person or a scheduler
 * would, or by a `signal_run` to the same server, which the wait must not
 * hold up. Through a real `Build`, a real state store, a real `McpServer`
 * and, for the last, `zuke mcp`'s own HTTP serving.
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
import { serveMcp } from "../../packages/core/src/mcp/command.ts";
import { serveStdio } from "../../packages/core/src/mcp/jsonrpc.ts";
import { within } from "../_until.ts";
import { type ToolReply, toolReply } from "../_mcp.ts";
import { runCli, withStateDir } from "./_harness.ts";

/** A release that waits for an approval before it ships. */
class Release extends Build {
  approval = target().description("Approval")
    .waitsFor((s) => s.on(externalSignal("approved")));
  ship = target().description("Ship").dependsOn(this.approval).executes(
    () => {},
  );
}

/** A JSON-RPC `tools/call` request for `name`. */
function toolCall(name: string, args: Record<string, unknown>) {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  };
}

/** Call an MCP tool on `server`, returning its text and error flag. */
async function call(
  server: McpServer,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolReply> {
  return toolReply(await server.handleMessage(toolCall(name, args)));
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

test("over zuke mcp's HTTP, a signal_run is answered while a wait_run on the same run waits", async () => {
  await withStateDir(async (dir) => {
    const ac = new AbortController();
    let setPort = (_: number) => {};
    const portReady = new Promise<number>((done) => (setPort = done));
    const served = serveMcp(new Release(), {
      http: { host: "127.0.0.1", port: 0 },
      allowRun: true,
      quiet: true,
      signal: ac.signal,
      readEnv: (name) => name === "ZUKE_STATE_DIR" ? dir : undefined,
      onListen: (address) => setPort(address.port),
    });
    const port = await portReady;
    const post = async (name: string, args: Record<string, unknown>) => {
      const res = await fetch(`http://127.0.0.1:${port}/`, {
        method: "POST",
        body: JSON.stringify(toolCall(name, args)),
      });
      return toolReply(await res.json()).text;
    };
    try {
      const started = await post("run:ship", {});
      const runId = /run (\S+) is suspended/.exec(started)?.[1] ?? "";
      const waited = post("wait_run", { runId, timeoutSeconds: 60 });
      const signalled = JSON.parse(
        await post("signal_run", { runId, signal: "approved" }),
      );
      assertEquals(signalled.ok, true);
      assertEquals(JSON.parse(await waited), {
        runId,
        status: "succeeded",
        finished: true,
      });
    } finally {
      ac.abort();
      await served;
    }
  });
});

test("over stdio, a wait_run still open when the input ends stops instead of holding the process", async () => {
  await withStateDir(async (dir) => {
    const server = new McpServer(new Release(), {
      allowRun: true,
      stateStore: new FileSystemStateStore(dir, defaultStateHost),
      readEnv: (name) => name === "ZUKE_STATE_DIR" ? dir : undefined,
    });
    const started = await call(server, "run:ship", {});
    const runId = /run (\S+) is suspended/.exec(started.text)?.[1] ?? "";
    const enc = new TextEncoder();
    const input = new ReadableStream<Uint8Array>({
      start(controller) {
        const line = JSON.stringify(
          toolCall("wait_run", { runId, timeoutSeconds: 1800 }),
        );
        controller.enqueue(enc.encode(`${line}\n`));
        controller.close();
      },
    });
    const written: string[] = [];
    const dec = new TextDecoder();
    await within(
      10_000,
      "serveStdio, with the input ended under an open wait",
      serveStdio(
        (message, ctx) => server.handleMessage(message, ctx),
        input,
        {
          write(bytes) {
            written.push(dec.decode(bytes));
            return Promise.resolve(bytes.length);
          },
        },
        (message) => server.unqueued(message),
      ),
    );
    const body = JSON.parse(toolReply(JSON.parse(written.join(""))).text);
    assertEquals(body.finished, false);
    assertEquals(body.status, "suspended");
    assertStringIncludes(body.note, "the caller is gone");
  });
});
