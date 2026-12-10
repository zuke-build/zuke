// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: a `run:` tool returns what the target body printed.
 *
 * A body prints through the ambient output sink — its `$` commands' live
 * output and its `console.log` — not through the reporter, so before #1302 a
 * run tool returned only the banner and the summary, and over stdio the body's
 * lines landed on stdout between the JSON-RPC messages. These drive a real
 * build through the real stdio transport: in-process with injected streams,
 * and as a real `mcp` process whose stdout must stay pure JSON-RPC.
 */

import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import {
  Build,
  FileTasks,
  parameter,
  RuntimeTasks,
  target,
} from "../../packages/core/mod.ts";
import { $ } from "../../packages/core/src/shell.ts";
import { serveMcp } from "../../packages/core/src/mcp/command.ts";
import type { AwaitedWriter } from "../../packages/core/src/stdio.ts";
import { EVAL, RUN_SCRIPT } from "../_eval.ts";
import { withTemp } from "../_temp.ts";

/** The secret the fixtures resolve, which no result may carry. */
const SECRET = "s3cr3t-status-key-0042";

/** A status script: it prints a pretty JSON document carrying its argument. */
const STATUS =
  "console.log(JSON.stringify({ healthy: true, key: process.argv.at(-1) }, null, 2))";

/** The two requests a client sends: the handshake, then the run. */
const REQUESTS = [
  {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18" },
  },
  {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "run:status", arguments: {} },
  },
].map((message) => JSON.stringify(message) + "\n").join("");

/** Whether `value` is a plain object. */
function isRec(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse every line of `stdout` as a JSON-RPC response, failing on any line
 * that is not one, and return the text of the response with id 2.
 */
function runResultText(stdout: string): string {
  let text: string | undefined;
  for (const line of stdout.split("\n")) {
    if (line === "") continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      throw new Error(`a stdout line is not JSON-RPC: ${line}`);
    }
    if (!isRec(message) || message.jsonrpc !== "2.0") {
      throw new Error(`a stdout line is not JSON-RPC: ${line}`);
    }
    if (message.id !== 2 || !isRec(message.result)) continue;
    const content = message.result.content;
    if (Array.isArray(content) && isRec(content[0])) {
      const block = content[0].text;
      if (typeof block === "string") text = block;
    }
  }
  if (text === undefined) throw new Error(`no run result in: ${stdout}`);
  return text;
}

/** Assert the run result carries the body's output, masked. */
function assertBodyOutput(text: string): void {
  assertStringIncludes(text, `"healthy": true`);
  assertStringIncludes(text, `"key": "[redacted]"`);
  assertStringIncludes(text, "console says [redacted]");
  assertStringIncludes(text, "succeeded");
  assertEquals(text.includes(SECRET), false);
}

class StatusBuild extends Build {
  token = parameter("Status API key").secret().from({
    resolve: () => Promise.resolve(SECRET),
  });
  status = target().description("Report the service status").readOnly()
    .executes(async () => {
      await $`${RuntimeTasks.execPath()} ${EVAL} ${STATUS} ${
        this.token.value ?? ""
      }`;
      console.log(`console says ${this.token.value}`);
    });
}

test("a run over stdio returns the body's command and console output, redacted", async () => {
  const written: string[] = [];
  const decoder = new TextDecoder();
  const output: AwaitedWriter = {
    write: (p) => {
      written.push(decoder.decode(p));
      return Promise.resolve(p.length);
    },
  };
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(REQUESTS));
      controller.close();
    },
  });
  const code = await serveMcp(new StatusBuild(), {
    allowRun: true,
    quiet: true,
    input,
    output,
  });
  assertEquals(code, 0);
  assertBodyOutput(runResultText(written.join("")));
});

/** The fixture build, run as a real `mcp` process; imports core by URL. */
const FIXTURE = `
import { Build, parameter, run, RuntimeTasks, target } from ${
  JSON.stringify(new URL("../../packages/core/mod.ts", import.meta.url).href)
};
import { $ } from ${
  JSON.stringify(
    new URL("../../packages/core/src/shell.ts", import.meta.url).href,
  )
};

class StatusBuild extends Build {
  token = parameter("Status API key").secret().env("STATUS_KEY");
  status = target().readOnly().executes(async () => {
    await $\`\${RuntimeTasks.execPath()} ${EVAL} \${${
      JSON.stringify(STATUS)
    }} \${this.token.value ?? ""}\`;
    console.log(\`console says \${this.token.value}\`);
  });
}

await run(StatusBuild);
`;

test("a real mcp process keeps its stdout pure JSON-RPC while a run prints", async () => {
  await withTemp(async (dir) => {
    const file = `${dir}/build.ts`;
    await FileTasks.writeText(file, FIXTURE);
    const out =
      await $`${RuntimeTasks.execPath()} ${RUN_SCRIPT} ${file} mcp --allow-run`
        .cwd(dir)
        .env({
          STATUS_KEY: SECRET,
          ZUKE_NO_BANNER: "1",
          ZUKE_STATE_DIR: `${dir}/state`,
        })
        .stdin(REQUESTS)
        .quiet()
        .noThrow();
    assertEquals(out.code, 0, out.stderr);
    assertBodyOutput(runResultText(out.stdout));
  }, { prefix: "zuke-mcp-out-" });
});
