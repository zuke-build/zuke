// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: a reviewer on the Claude subscription (`claude-code`) gating a
 * real build through the CLI `main()`, with the Claude Code CLI faked at the
 * reviewer's `runTool` seam and the fallback's API at its `fetch` seam —
 * proving the subscription path, and its fallback, gate a build as a whole.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import { Build, target } from "../../packages/core/mod.ts";
import { CommandOutput } from "../../packages/core/src/shell.ts";
import type { ToolSettings } from "../../packages/core/src/tooling.ts";
import { securityReviewer } from "../../packages/ai/mod.ts";
import { runCli } from "./_harness.ts";
import { withEnv } from "../_env.ts";

const DIFF = "diff --git a/src/app.ts b/src/app.ts\n" +
  "--- a/src/app.ts\n+++ b/src/app.ts\n@@\n+const x = eval(input);\n";

/** What `claude --print --output-format json` prints for an assessment. */
function cliResult(assessment: unknown): CommandOutput {
  return new CommandOutput(
    0,
    JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      structured_output: assessment,
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
    "",
  );
}

/** An OpenAI chat-completions response carrying `assessment`. */
function openai(assessment: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(assessment) } }],
    }),
    { status: 200 },
  );
}

const CRITICAL = {
  score: 9,
  severity: "critical",
  summary: "eval of input",
  findings: [{ title: "Eval of user input", severity: "critical" }],
};

const CLEAN = { score: 0, severity: "none", summary: "fine", findings: [] };

/** A build whose `deploy` is gated by `review`, recording what ran. */
function pipeline(
  run: (settings: ToolSettings) => Promise<CommandOutput>,
  fetch: typeof globalThis.fetch,
  executed: string[],
) {
  return class Pipeline extends Build {
    review = securityReviewer((r) =>
      r.provider("claude-code").apiKey("subscription-token")
        .fallback((f) => f.provider("openai").apiKey("sk-openai"))
        .diff((d) => d.text(DIFF))
        .runTool(run).fetch(fetch)
        .installCli(() => Promise.resolve("/opt/claude/bin/claude"))
    );
    deploy = target()
      .validateBefore(this.review)
      .executes(() => {
        executed.push("deploy");
        return Promise.resolve();
      });
  };
}

test("a subscription review gates a real build through the CLI", async () => {
  const argvs: string[][] = [];
  const executed: string[] = [];
  const unreachable =
    (() => Promise.reject(new Error("no API call expected"))) as typeof fetch;
  const Pipeline = pipeline(
    (settings) => {
      argvs.push(settings.argv());
      return Promise.resolve(cliResult(CRITICAL));
    },
    unreachable,
    executed,
  );
  await withEnv({ GITHUB_STEP_SUMMARY: undefined }, async () => {
    const result = await runCli(Pipeline, ["deploy"]);
    // The critical finding came through the CLI and tripped the gate.
    assertEquals(result.code === 0, false);
    assertEquals(executed, []);
    assertEquals(result.out.includes("claude-code/claude-opus-5-5"), true);
  });
  assertEquals(argvs.length, 1);
  assertEquals(argvs[0].includes("--safe-mode"), true);
});

test("a failing subscription falls back and the build still gets its review", async () => {
  let cliCalls = 0;
  let apiCalls = 0;
  const executed: string[] = [];
  const Pipeline = pipeline(
    () => {
      cliCalls++;
      return Promise.resolve(
        new CommandOutput(
          1,
          JSON.stringify({ is_error: true, result: "usage limit reached" }),
          "",
        ),
      );
    },
    (() => {
      apiCalls++;
      return Promise.resolve(openai(CLEAN));
    }) as typeof fetch,
    executed,
  );
  await withEnv({ GITHUB_STEP_SUMMARY: undefined }, async () => {
    const result = await runCli(Pipeline, ["deploy"]);
    assertEquals(result.code, 0);
    assertEquals(executed, ["deploy"]);
    const output = result.out + result.err;
    assertEquals(output.includes("usage limit reached"), true);
    assertEquals(output.includes("reviewed instead"), true);
  });
  assertEquals(cliCalls, 1);
  assertEquals(apiCalls, 1);
});
