// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import type { AwaitedWriter } from "../src/stdio.ts";
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "../../../tests/_assert.ts";
import { Build, parameter, RuntimeTasks, target } from "../mod.ts";
import { $, type SpawnedProcess } from "../src/shell.ts";
import { EVAL } from "../../../tests/_eval.ts";
import { recorder } from "../../../tests/_fakes.ts";
import { until, within } from "../../../tests/_until.ts";
import { field } from "../../../tests/_mcp.ts";
import {
  type JsonRpcResponse,
  METHOD_NOT_FOUND,
  serveStdio,
} from "../src/mcp/jsonrpc.ts";
import { McpServer } from "../src/mcp/server.ts";
import {
  negotiateInitialize,
  PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  unsupportedProtocolVersion,
} from "../src/mcp/protocol.ts";
import { serveMcp } from "../src/mcp/command.ts";

/** A small build with parameters and a dependency edge, for the server tests. */
class Demo extends Build {
  environment = parameter("Target environment").options("dev", "prod")
    .required();
  workers = parameter("Upload workers").number().default(2);
  lint = target().description("Lint the code").executes(() => {});
  build = target().description("Build the app").dependsOn(this.lint).executes(
    () => {},
  );
}

/** A JSON-RPC request object for `method` with `id` 1. */
function req(method: string, params?: unknown): Record<string, unknown> {
  return { jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) };
}

/** Read the single text block out of a `tools/call` result. */
function callText(result: unknown): { text: string; isError: boolean } {
  if (
    typeof result !== "object" || result === null || !("content" in result)
  ) throw new Error("not a tool result");
  const content = (result as { content: Array<{ text: string }> }).content;
  const isError = (result as { isError?: boolean }).isError ?? false;
  return { text: content[0].text, isError };
}

/** The result of `res`, failing the test plainly when there is no response. */
function resultOf(res: JsonRpcResponse | null): unknown {
  if (res === null) throw new Error("the server sent no response");
  return res.result;
}

test("initialize echoes the client's protocol version and names the server", async () => {
  const server = new McpServer(new Demo());
  const res = await server.handleMessage(
    req("initialize", { protocolVersion: "2024-11-05" }),
  );
  const result = res?.result as Record<string, unknown>;
  // A supported version is echoed back.
  assertEquals(result.protocolVersion, "2024-11-05");
  assertEquals((result.serverInfo as { name: string }).name, "zuke");
  // With no version supplied, it answers with the server's newest.
  const res2 = await server.handleMessage(req("initialize", {}));
  assertEquals(
    (resultOf(res2) as Record<string, unknown>).protocolVersion,
    PROTOCOL_VERSION,
  );
  // An unsupported version is NOT reflected back; the server offers its newest.
  const res3 = await server.handleMessage(
    req("initialize", { protocolVersion: "1999-01-01" }),
  );
  assertEquals(
    (resultOf(res3) as Record<string, unknown>).protocolVersion,
    PROTOCOL_VERSION,
  );
});

test("ping returns an empty result", async () => {
  const server = new McpServer(new Demo());
  const res = await server.handleMessage(req("ping"));
  assertEquals(res?.result, {});
});

test("tools/list is read-only until running is allowed", async () => {
  const readOnly = new McpServer(new Demo());
  const res = await readOnly.handleMessage(req("tools/list"));
  const tools = (resultOf(res) as { tools: Array<{ name: string }> }).tools;
  assertEquals(tools.map((t) => t.name), [
    "list_targets",
    "describe_build",
    "graph",
  ]);

  const withRun = new McpServer(new Demo(), { allowRun: true });
  const res2 = await withRun.handleMessage(req("tools/list"));
  const names = (resultOf(res2) as { tools: Array<{ name: string }> }).tools
    .map((
      t,
    ) => t.name);
  assertEquals(names.includes("run:lint"), true);
  assertEquals(names.includes("run:build"), true);
});

test("a run tool's schema is built from the build's parameters", async () => {
  const server = new McpServer(new Demo(), { allowRun: true });
  const res = await server.handleMessage(req("tools/list"));
  const tools = (resultOf(res) as {
    tools: Array<
      {
        name: string;
        inputSchema: {
          properties: Record<string, unknown>;
          required?: string[];
        };
        annotations?: { destructiveHint?: boolean };
      }
    >;
  }).tools;
  const run = tools.find((t) => t.name === "run:build");
  if (!run) throw new Error("missing run:build");
  // Declared parameters become typed properties; the required one is required.
  assertEquals(run.inputSchema.required, ["environment"]);
  assertEquals("workers" in run.inputSchema.properties, true);
  assertEquals("dryRun" in run.inputSchema.properties, true);
  assertEquals(run.annotations?.destructiveHint, true);
});

test("the read tools report the build's shape", async () => {
  const server = new McpServer(new Demo());
  const targets = callText(
    (await server.handleMessage(
      req("tools/call", { name: "list_targets" }),
    ))?.result,
  );
  assertStringIncludes(targets.text, "lint");
  assertEquals(targets.isError, false);

  const describe = callText(
    (await server.handleMessage(
      req("tools/call", { name: "describe_build" }),
    ))?.result,
  );
  assertStringIncludes(describe.text, "parameters");

  const graph = callText(
    (await server.handleMessage(req("tools/call", { name: "graph" })))?.result,
  );
  assertStringIncludes(graph.text, "build -> lint");
});

test("running is refused until --allow-run", async () => {
  const server = new McpServer(new Demo()); // allowRun defaults to false
  const res = await server.handleMessage(
    req("tools/call", { name: "run:build", arguments: { environment: "dev" } }),
  );
  const out = callText(res?.result);
  assertEquals(out.isError, true);
  assertStringIncludes(out.text, "--allow-run");
});

test("running a target executes it and returns the captured output", async () => {
  const server = new McpServer(new Demo(), { allowRun: true });
  const res = await server.handleMessage(
    req("tools/call", { name: "run:build", arguments: { environment: "dev" } }),
  );
  const out = callText(res?.result);
  assertEquals(out.isError, false);
  assertStringIncludes(out.text, "build");
  assertStringIncludes(out.text, "succeeded");
});

test("a run redacts secret values from the captured output", async () => {
  class Secretive extends Build {
    // A secret sourced at run time; its value must never reach the client.
    token = parameter("API token").secret().from({
      resolve: () => Promise.resolve("s3cr3t-token-xyz"),
    });
    leak = target().executes(() => {
      // A failure that embeds the secret in its message.
      throw new Error(`auth failed for ${this.token.value}`);
    });
  }
  const server = new McpServer(new Secretive(), { allowRun: true });
  const res = await server.handleMessage(
    req("tools/call", { name: "run:leak" }),
  );
  const out = callText(res?.result);
  assertEquals(out.isError, true);
  assertStringIncludes(out.text, "[redacted]");
  assertEquals(out.text.includes("s3cr3t-token-xyz"), false);
});

test("a run missing a required parameter fails through the result", async () => {
  const server = new McpServer(new Demo(), { allowRun: true });
  // environment is required and unset in the (hermetic) environment.
  const res = await server.handleMessage(
    req("tools/call", { name: "run:build", arguments: {} }),
  );
  const out = callText(res?.result);
  assertEquals(out.isError, true);
});

test("a dry-run plans without failing on a missing body result", async () => {
  const server = new McpServer(new Demo(), { allowRun: true });
  const res = await server.handleMessage(
    req("tools/call", {
      name: "run:lint",
      arguments: { environment: "dev", dryRun: true },
    }),
  );
  const out = callText(res?.result);
  assertEquals(out.isError, false);
});

test("an unknown target or tool is surfaced through the result, not the transport", async () => {
  const server = new McpServer(new Demo(), { allowRun: true });
  const unknownTarget = callText(
    (await server.handleMessage(
      req("tools/call", {
        name: "run:nope",
        arguments: { environment: "dev" },
      }),
    ))?.result,
  );
  assertEquals(unknownTarget.isError, true);
  // A run call to a nonexistent target is reported identically to a
  // disallowed one ("Unknown tool: run:<name>"), so denial leaks nothing.
  assertStringIncludes(unknownTarget.text, "Unknown tool: run:nope");

  const unknownTool = callText(
    (await server.handleMessage(
      req("tools/call", { name: "no-such-tool" }),
    ))?.result,
  );
  assertEquals(unknownTool.isError, true);
  assertStringIncludes(unknownTool.text, "Unknown tool");
});

test("a run rejects a non-scalar argument instead of coercing it", async () => {
  const server = new McpServer(new Demo(), { allowRun: true });
  const res = await server.handleMessage(
    req("tools/call", {
      name: "run:build",
      // An object where a scalar is expected must be refused, not stringified.
      arguments: { environment: { injected: true } },
    }),
  );
  const out = callText(res?.result);
  assertEquals(out.isError, true);
  assertStringIncludes(out.text, "Invalid argument type");
  assertStringIncludes(out.text, "environment");
});

test("a run accepts a list argument for an array parameter", async () => {
  class WithTags extends Build {
    tags = parameter("Image tags").array();
    ship = target().executes(() => {});
  }
  const server = new McpServer(new WithTags(), { allowRun: true });
  const res = await server.handleMessage(
    req("tools/call", {
      name: "run:ship",
      arguments: { tags: ["latest", "canary"] },
    }),
  );
  // The list is accepted (joined like a repeated flag) and the run succeeds.
  assertEquals(callText(res?.result).isError, false);
  // A list for a non-array parameter, or a nested non-scalar, is rejected.
  const bad = await server.handleMessage(
    req("tools/call", {
      name: "run:ship",
      arguments: { tags: [{ nested: 1 }] },
    }),
  );
  assertEquals(callText(bad?.result).isError, true);
});

test("tools/call validates its parameters", async () => {
  const server = new McpServer(new Demo());
  const res = await server.handleMessage(req("tools/call", {}));
  assertEquals(res?.error?.message, "tools/call requires a tool name");
  const res2 = await server.handleMessage(req("tools/call", { name: 5 }));
  assertStringIncludes(res2?.error?.message ?? "", "must be a string");
});

test("an unknown method errors; an invalid message is rejected", async () => {
  const server = new McpServer(new Demo());
  const res = await server.handleMessage(req("does/not/exist"));
  assertEquals(res?.error?.code, METHOD_NOT_FOUND);
  const bad = await server.handleMessage({ jsonrpc: "2.0", id: 1 });
  assertStringIncludes(bad?.error?.message ?? "", "Invalid Request");
});

test("notifications never get a reply", async () => {
  const server = new McpServer(new Demo());
  const initialized = await server.handleMessage({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assertEquals(initialized, null);
  // An id-less unknown request is treated as a notification, so also silent.
  const other = await server.handleMessage({ jsonrpc: "2.0", method: "foo" });
  assertEquals(other, null);
});

// --- transport (serveStdio / serveMcp) ---

/** A ReadableStream that emits the given string chunks, then closes. */
function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
      controller.close();
    },
  });
}

/** A AwaitedWriter that records everything written, decodable as JSON lines. */
function capturingWriter(): { output: AwaitedWriter; messages(): unknown[] } {
  const parts: string[] = [];
  const dec = new TextDecoder();
  return {
    output: {
      write(p) {
        parts.push(dec.decode(p));
        return Promise.resolve(p.length);
      },
    },
    messages: () =>
      parts.join("").split("\n").filter((l) => l.trim() !== "").map((l) =>
        JSON.parse(l)
      ),
  };
}

test("serveStdio frames messages and answers each request", async () => {
  const seen: unknown[] = [];
  const { output, messages } = capturingWriter();
  await serveStdio(
    (message) => {
      seen.push(message);
      const id = (message as { id?: number }).id ?? null;
      return Promise.resolve(
        id === null ? null : { jsonrpc: "2.0", id, result: { ok: true } },
      );
    },
    // A request, a notification (no id → no reply), split across chunk boundaries.
    streamOf(
      '{"jsonrpc":"2.0","id":1,"method":"a"}\n{"jsonrpc":"2.0",',
      '"method":"n"}\n',
    ),
    output,
  );
  assertEquals(seen.length, 2);
  const out = messages();
  assertEquals(out.length, 1); // only the request got a reply
  assertEquals((out[0] as { id: number }).id, 1);
});

test("serveStdio answers an unqueued message beside the queue, and waits for it at the end", async () => {
  const { output, messages } = capturingWriter();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await within(
    5_000,
    "serveStdio, with the slow message aside",
    serveStdio(
      async (message) => {
        const raw = field(message, "id");
        const id = typeof raw === "number" ? raw : null;
        // The slow one waits for the message after it, which a queue would
        // never reach while the slow one held it.
        if (id === 1) await held;
        if (id === 2) release();
        return { jsonrpc: "2.0", id, result: {} };
      },
      streamOf(
        '{"jsonrpc":"2.0","id":1,"method":"slow"}\n',
        '{"jsonrpc":"2.0","id":2,"method":"fast"}\n',
      ),
      output,
      (message) => field(message, "method") === "slow",
    ),
  );
  assertEquals(
    messages().map((m) => field(m, "id")),
    [2, 1],
  );
});

test("serveStdio ends with the error when an unqueued reply cannot be written, and reads no further", async () => {
  const handled: unknown[] = [];
  let failWrite = () => {};
  const writeFailed = new Promise<void>((done) => (failWrite = done));
  const output: AwaitedWriter = {
    write() {
      failWrite();
      return Promise.reject(new Error("stdout closed"));
    },
  };
  const enc = new TextEncoder();
  const lines = [
    '{"jsonrpc":"2.0","id":1,"method":"slow"}\n',
    '{"jsonrpc":"2.0","id":2,"method":"fast"}\n',
  ];
  let sent = 0;
  // The second line arrives only once the first one's reply has failed.
  const input = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (sent === 1) {
        await writeFailed;
        for (let i = 0; i < 20; i++) await Promise.resolve();
      }
      const line = lines[sent++];
      if (line === undefined) controller.close();
      else controller.enqueue(enc.encode(line));
    },
  });
  await assertRejects(
    () =>
      serveStdio(
        (message) => {
          handled.push(field(message, "id"));
          return Promise.resolve({ jsonrpc: "2.0", id: 1, result: {} });
        },
        input,
        output,
        (message) => field(message, "method") === "slow",
      ),
    Error,
    "stdout closed",
  );
  assertEquals(handled, [1]);
});

test("serveStdio parses a line once for the queue choice and the handler, and lets a throwing choice surface", async () => {
  const picked: unknown[] = [];
  const handled: unknown[] = [];
  const { output } = capturingWriter();
  await serveStdio(
    (message) => {
      handled.push(message);
      return Promise.resolve({ jsonrpc: "2.0", id: 1, result: {} });
    },
    streamOf('{"jsonrpc":"2.0","id":1,"method":"ping"}\n'),
    output,
    (message) => {
      picked.push(message);
      return false;
    },
  );
  assertEquals(picked.length, 1);
  // The very same object: one parse, not two.
  assertEquals(picked[0] === handled[0], true);
  await assertRejects(
    () =>
      serveStdio(
        () => Promise.resolve(null),
        streamOf('{"jsonrpc":"2.0","id":1,"method":"ping"}\n'),
        capturingWriter().output,
        () => {
          throw new Error("bad queue choice");
        },
      ),
    Error,
    "bad queue choice",
  );
});

test("serveStdio processes a final line the stream never terminated", async () => {
  const seen: unknown[] = [];
  const { output, messages } = capturingWriter();
  await serveStdio(
    (message) => {
      seen.push(message);
      return Promise.resolve({ jsonrpc: "2.0", id: 1, result: {} });
    },
    // No trailing newline — the last message must still be handled.
    streamOf('{"jsonrpc":"2.0","id":1,"method":"ping"}'),
    output,
  );
  assertEquals(seen.length, 1);
  assertEquals(messages().length, 1);
});

test("serveStdio survives a throwing dispatch and keeps reading", async () => {
  const { output, messages } = capturingWriter();
  await serveStdio(
    (message) => {
      // The first message blows up inside dispatch. Without a backstop the
      // rejection escapes the read loop and every later message on the
      // connection is silently lost.
      if ((message as { id?: number }).id === 1) {
        return Promise.reject(new Error("boom"));
      }
      return Promise.resolve({ jsonrpc: "2.0" as const, id: 2, result: {} });
    },
    streamOf(
      '{"jsonrpc":"2.0","id":1,"method":"a"}\n{"jsonrpc":"2.0","id":2,"method":"b"}\n',
    ),
    output,
  );
  const out = messages();
  assertEquals(out.length, 2);
  // The failure is reported as an internal error correlated to its own id…
  assertEquals((out[0] as { id: number }).id, 1);
  assertEquals((out[0] as { error: { code: number } }).error.code, -32603);
  // …and the connection carried on.
  assertEquals((out[1] as { id: number }).id, 2);
});

test("serveStdio answers an unparseable line with a parse error", async () => {
  const { output, messages } = capturingWriter();
  await serveStdio(
    () => Promise.resolve(null),
    streamOf("not json{\n"),
    output,
  );
  const out = messages();
  assertEquals((out[0] as { error: { code: number } }).error.code, -32700);
});

test("serveMcp prints a startup banner to stderr unless quiet", async () => {
  const { output } = capturingWriter();
  const original = console.error;
  const banner: string[] = [];
  console.error = (...args: unknown[]) => void banner.push(args.join(" "));
  try {
    await serveMcp(new Demo(), {
      allowRun: true, // exercises the "run enabled" mode label
      input: streamOf(""),
      output,
    });
  } finally {
    console.error = original;
  }
  assertStringIncludes(banner.join("\n"), "run enabled");
});

test("serveMcp runs the whole handshake over injected streams", async () => {
  const { output, messages } = capturingWriter();
  const code = await serveMcp(new Demo(), {
    quiet: true,
    input: streamOf(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n' +
        '{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n',
    ),
    output,
  });
  assertEquals(code, 0);
  const out = messages();
  assertEquals(out.length, 2);
  assertStringIncludes(JSON.stringify(out[0]), "zuke");
  assertStringIncludes(JSON.stringify(out[1]), "list_targets");
});

test("the stdio banner reports read-only when running is not enabled", async () => {
  const { output } = capturingWriter();
  const original = console.error;
  const banner: string[] = [];
  console.error = (...args: unknown[]) => void banner.push(args.join(" "));
  try {
    await serveMcp(new Demo(), { input: streamOf(""), output });
  } finally {
    console.error = original;
  }
  const text = banner.join("\n");
  assertStringIncludes(text, "read-only");
  assertEquals(text.includes("run enabled"), false);
});

test("the newest advertised revision is the newest one this server implements", () => {
  // Guards against the version list drifting ahead of the behaviour. The
  // revision after this one, 2026-07-28, is not a superset: it removes
  // `initialize` and `ping`, requires a `server/discover` RPC, and makes
  // `resultType` and the `tools/list` caching hints mandatory. Adding it here
  // without that work would advertise a wire protocol this server does not
  // speak, so the list stops where the behaviour does.
  assertEquals(PROTOCOL_VERSION, "2025-11-25");
  assertEquals(SUPPORTED_PROTOCOL_VERSIONS.includes("2026-07-28"), false);
  // The list is newest-first, which is what makes the offer correct: asserted
  // through negotiation rather than by comparing the constant to its own
  // definition, which no edit could have made fail.
  const { result } = negotiateInitialize(
    { protocolVersion: "1999-01-01" },
    "v",
  );
  assertEquals(result.protocolVersion, "2025-11-25");
});

test("an unsupported MCP-Protocol-Version header is refused", () => {
  // Required of a server since 2025-06-18: a client must not proceed on a
  // revision the server never agreed to.
  assertEquals(unsupportedProtocolVersion(null), undefined);
  assertEquals(unsupportedProtocolVersion("2025-11-25"), undefined);
  assertEquals(unsupportedProtocolVersion("2024-11-05"), undefined);
  // Absent in practice, but an empty header is not a claim about a version.
  assertEquals(unsupportedProtocolVersion("  "), undefined);
  // A proxy that re-adds a header the client already sent produces a
  // comma-joined pair. Every value is checked, so a correctly-versioned client
  // is not refused for its proxy's duplication...
  assertEquals(
    unsupportedProtocolVersion("2025-11-25, 2025-11-25"),
    undefined,
  );
  // ...while copies that disagree are refused rather than resolved by picking
  // one. Nothing here could say which applies, and a header whose meaning
  // depends on which intermediary you ask is the ambiguity the check removes.
  assertStringIncludes(
    unsupportedProtocolVersion("2025-11-25, 2025-06-18") ?? "",
    "more than one revision",
  );
  // A single unsupported value still refuses, and names itself.
  assertStringIncludes(
    unsupportedProtocolVersion("2026-07-28") ?? "",
    "2026-07-28",
  );
  assertStringIncludes(
    unsupportedProtocolVersion("2025-11-25, 2026-07-28") ?? "",
    "more than one revision",
  );
  const refused = unsupportedProtocolVersion("2026-07-28");
  assertStringIncludes(refused ?? "", "2026-07-28");
  assertStringIncludes(refused ?? "", "2025-11-25");
});

test("a run returns the body's command and console output, redacted", async () => {
  // A command printing a JSON document, as a status script would.
  const script =
    `console.log(JSON.stringify({ healthy: true, key: process.argv.at(-1) }, null, 2))`;
  class Status extends Build {
    token = parameter("API token").secret().from({
      resolve: () => Promise.resolve("s3cr3t-status-key"),
    });
    status = target().readOnly().executes(async () => {
      await $`${RuntimeTasks.execPath()} ${EVAL} ${script} ${
        this.token.value ?? ""
      }`;
      console.log(`checked with ${this.token.value}`);
      console.log(
        await $`${RuntimeTasks.execPath()} ${EVAL} ${"console.log('quiet text')"}`
          .quiet().text(),
      );
    });
  }
  const printed: string[] = [];
  const original = console.log;
  console.log = (...data: unknown[]) => void printed.push(data.join(" "));
  let out: { text: string; isError: boolean };
  try {
    const server = new McpServer(new Status(), { allowRun: true });
    out = callText(resultOf(
      await server.handleMessage(req("tools/call", { name: "run:status" })),
    ));
  } finally {
    console.log = original;
  }
  assertEquals(out.isError, false);
  assertStringIncludes(out.text, `"healthy": true`);
  assertStringIncludes(out.text, `"key": "[redacted]"`);
  assertStringIncludes(out.text, "checked with [redacted]");
  assertStringIncludes(out.text, "quiet text");
  assertEquals(out.text.includes("s3cr3t-status-key"), false);
  // In order: the body's output sits between the target's header and the
  // summary, before the status line.
  const body = out.text.indexOf(`"healthy"`);
  assertEquals(body < out.text.indexOf("checked with"), true);
  assertEquals(
    out.text.indexOf("checked with") < out.text.indexOf("succeeded"),
    true,
  );
  // Nothing went to the console, which over stdio is the protocol channel.
  assertEquals(printed.some((line) => line.includes("checked with")), false);
});

test("a run that throws still returns the output it printed", async () => {
  class Throws extends Build {
    boom = target().executes(() => {
      console.log("printed before the throw");
    });
    // A lifecycle hook throwing is a framework error `execute` rethrows.
    override onFinish(): void {
      throw new Error("hook failed");
    }
  }
  const server = new McpServer(new Throws(), { allowRun: true });
  const out = callText(resultOf(
    await server.handleMessage(req("tools/call", { name: "run:boom" })),
  ));
  assertEquals(out.isError, true);
  assertStringIncludes(out.text, "printed before the throw");
  assertStringIncludes(out.text, "errored during execution");
});

test("concurrent runs each get only their own body output", async () => {
  /** Resolves on the next macrotask, so the two runs interleave. */
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  class Twins extends Build {
    left = target().readOnly().executes(async () => {
      console.log("left one");
      await tick();
      console.log("left two");
    });
    right = target().readOnly().executes(async () => {
      console.log("right one");
      await tick();
      console.log("right two");
    });
  }
  const server = new McpServer(new Twins(), { allowRun: true });
  const [left, right] = await Promise.all(
    ["run:left", "run:right"].map(async (name) =>
      callText(resultOf(
        await server.handleMessage(req("tools/call", { name })),
      ))
    ),
  );
  assertStringIncludes(left.text, "left one\nleft two");
  assertStringIncludes(right.text, "right one\nright two");
  assertEquals(left.text.includes("right"), false);
  assertEquals(right.text.includes("left"), false);
});

test("a service a run leaves behind writes to the server's log, not the result", async () => {
  let service: SpawnedProcess | undefined;
  class Leaves extends Build {
    serve = target().readOnly().executes(() => {
      service =
        $`${RuntimeTasks.execPath()} ${EVAL} ${"console.log('service up'); setTimeout(() => console.log('service late'), 300)"}`
          .spawn();
    });
  }
  const log = recorder();
  const server = new McpServer(new Leaves(), { allowRun: true, log });
  const out = callText(resultOf(
    await server.handleMessage(req("tools/call", { name: "run:serve" })),
  ));
  assertEquals(out.isError, false);
  assertEquals(out.text.includes("service late"), false);
  await service?.status;
  await until("the late line", () => log.text().includes("service late"));
});
