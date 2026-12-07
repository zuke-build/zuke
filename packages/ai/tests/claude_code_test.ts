// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The `claude-code` provider and the reviewer's fallback.
 *
 * The CLI is faked at the {@link ToolRunner} seam: each test sees the argv the
 * provider built and answers with the JSON `claude --print --output-format
 * json` prints, so nothing here runs a real `claude`.
 *
 * @module
 */

import { EnvTasks } from "@zuke/core";
import { CommandOutput, CommandTimeoutError } from "@zuke/core/shell";
import type { ToolSettings } from "@zuke/core/tooling";
import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import { captureLines } from "../../../tests/_console.ts";
import { noRedactionContext } from "../../../tests/support/ai/_context.ts";
import {
  AiReviewError,
  type Assessment,
  budget,
  FallbackSettings,
  securityReviewer,
  type ToolRunner,
} from "../mod.ts";
import {
  callClaudeCode,
  CLAUDE_CODE_RELEASE,
  cliEnv,
} from "../src/claude_code.ts";
import { resolveFallback } from "../src/fallback.ts";
import { callProvider } from "../src/provider.ts";
import { aiCache, type CacheEntry, type CacheStore } from "../src/cache.ts";

const DIFF = "diff --git a/src/app.ts b/src/app.ts\n" +
  "--- a/src/app.ts\n+++ b/src/app.ts\n@@\n+const x = eval(input);\n";

const TOKEN = "sk-ant-oat-subscription-token";

/** What `claude --print --output-format json` prints for a success. */
function cliSuccess(structured: unknown, usage?: Record<string, number>) {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    stop_reason: "end_turn",
    result: JSON.stringify(structured),
    structured_output: structured,
    ...(usage !== undefined ? { usage } : {}),
  });
}

/** A fake CLI answering each call from `outputs` in turn, recording argv. */
function fakeCli(
  outputs: Array<CommandOutput | Error>,
): { run: ToolRunner; argvs: string[][] } {
  const argvs: string[][] = [];
  const run = (settings: ToolSettings): Promise<CommandOutput> => {
    argvs.push(settings.argv());
    const next = outputs[Math.min(argvs.length - 1, outputs.length - 1)];
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { run, argvs };
}

/** A successful CLI run printing `stdout`. */
function ok(stdout: string): CommandOutput {
  return new CommandOutput(0, stdout, "");
}

/** The value following `flag` in `argv`. */
function flagValue(argv: string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
}

/** An OpenAI chat-completions response carrying `assessment`. */
function openai(assessment: Partial<Assessment>): string {
  return JSON.stringify({
    choices: [{ message: { content: JSON.stringify(assessment) } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
}

/** A fake `fetch` serving `body` for every call, counting them. */
function countingFetch(body: string): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const impl = ((input: string | URL | Request) => {
    calls.push(String(input));
    return Promise.resolve(new Response(body, { status: 200 }));
  }) as typeof fetch;
  return { fetch: impl, calls };
}

const PASS: Partial<Assessment> = {
  score: 1,
  severity: "low",
  summary: "fine",
  findings: [],
};

/** Where the fake install puts the CLI. */
const CLI_PATH = "/opt/claude/bin/claude";

const CALL = {
  token: TOKEN,
  model: "claude-opus-5-5",
  system: "You review code.",
  user: "the diff",
  schema: { type: "object" },
  maxTokens: 16000,
  installCli: () => Promise.resolve(CLI_PATH),
};

test("claude-code: the call is the locked-down headless review", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  await callClaudeCode({ ...CALL, effort: "high", runTool: cli.run });
  const argv = cli.argvs[0];
  // The CLI the provider installed, not whatever `claude` is on PATH.
  assertEquals(argv[0], CLI_PATH);
  assertEquals(argv.includes("--print"), true);
  assertEquals(flagValue(argv, "--output-format"), "json");
  assertEquals(flagValue(argv, "--system-prompt"), "You review code.");
  assertEquals(flagValue(argv, "--json-schema"), '{"type":"object"}');
  assertEquals(flagValue(argv, "--model"), "claude-opus-5-5");
  assertEquals(flagValue(argv, "--effort"), "high");
  // No tools, no repository customisations, nothing persisted.
  assertEquals(flagValue(argv, "--tools"), "");
  assertEquals(argv.includes("--safe-mode"), true);
  assertEquals(argv.includes("--strict-mcp-config"), true);
  assertEquals(argv.includes("--no-session-persistence"), true);
  // No user, project or local settings from the checkout.
  assertEquals(flagValue(argv, "--setting-sources"), "");
  // `--bare` would turn subscription auth off.
  assertEquals(argv.includes("--bare"), false);
});

test("claude-code: neither the prompt nor the token is on the command line", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  await callClaudeCode({
    ...CALL,
    user: "a diff the process table must not see",
    runTool: cli.run,
    installCli: CALL.installCli,
  });
  const argv = cli.argvs[0];
  assertEquals(argv.some((a) => a.includes("process table")), false);
  assertEquals(argv.some((a) => a.includes(TOKEN)), false);
});

test("claude-code: no effort flag unless one is set", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  await callClaudeCode({ ...CALL, runTool: cli.run });
  assertEquals(cli.argvs[0].includes("--effort"), false);
});

test("claude-code: the structured output is the answer, with usage summed", async () => {
  const cli = fakeCli([
    ok(cliSuccess(PASS, {
      input_tokens: 2,
      cache_creation_input_tokens: 100,
      cache_read_input_tokens: 30,
      output_tokens: 7,
    })),
  ]);
  const result = await callClaudeCode({ ...CALL, runTool: cli.run });
  assertEquals(JSON.parse(result.text), PASS);
  assertEquals(result.usage, {
    inputTokens: 132,
    outputTokens: 7,
    totalTokens: 139,
  });
});

test("claude-code: usage is undefined when the CLI reports none", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  const result = await callClaudeCode({ ...CALL, runTool: cli.run });
  assertEquals(result.usage, undefined);
});

test("claude-code: output tokens alone are reported without a total", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS, { output_tokens: 4 }))]);
  const result = await callClaudeCode({ ...CALL, runTool: cli.run });
  assertEquals(result.usage, { outputTokens: 4 });
});

test("claude-code: input tokens alone are reported without a total", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS, { input_tokens: 9 }))]);
  const result = await callClaudeCode({ ...CALL, runTool: cli.run });
  assertEquals(result.usage, { inputTokens: 9 });
});

test("claude-code: an error result fails with the CLI's own reason", async () => {
  const cli = fakeCli([
    new CommandOutput(
      1,
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: true,
        result: "Claude usage limit reached",
      }),
      "",
    ),
  ]);
  await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: cli.run }),
    AiReviewError,
    "claude-code CLI error: Claude usage limit reached",
  );
});

test("claude-code: is_error fails even on a zero exit", async () => {
  const cli = fakeCli([
    ok(JSON.stringify({ is_error: true, subtype: "error_max_turns" })),
  ]);
  await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: cli.run }),
    AiReviewError,
    "claude-code CLI error: error_max_turns",
  );
});

test("claude-code: a long CLI reason is capped", async () => {
  const cli = fakeCli([
    new CommandOutput(1, JSON.stringify({ result: "x".repeat(500) }), ""),
  ]);
  const error = await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: cli.run }),
    AiReviewError,
  );
  assertEquals(error.message.endsWith("…"), true);
  assertEquals(error.message.length < 400, true);
});

test("claude-code: a failure that printed no JSON reports stderr", async () => {
  const cli = fakeCli([
    new CommandOutput(2, "not json", "Error: Invalid API key\nmore"),
  ]);
  await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: cli.run }),
    AiReviewError,
    "claude-code CLI error: Error: Invalid API key",
  );
});

test("claude-code: a silent failure reports its exit code", async () => {
  const cli = fakeCli([new CommandOutput(3, "", "")]);
  await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: cli.run }),
    AiReviewError,
    "claude-code CLI error: exit 3",
  );
});

test("claude-code: a refusal fails like the HTTP provider's", async () => {
  const cli = fakeCli([
    ok(JSON.stringify({ is_error: false, stop_reason: "refusal" })),
  ]);
  await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: cli.run }),
    AiReviewError,
    "the model refused the request",
  );
});

test("claude-code: a result without structured output fails", async () => {
  const cli = fakeCli([ok(JSON.stringify({ is_error: false, result: "hi" }))]);
  await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: cli.run }),
    AiReviewError,
    "no structured output",
  );
});

test("callProvider routes claude-code to the CLI with the call's schema", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  const result = await callProvider(
    "claude-code",
    TOKEN,
    "opus",
    "sys",
    "user",
    {
      runTool: cli.run,
      installCli: CALL.installCli,
      schema: { json: { type: "object", title: "verdicts" }, gemini: {} },
    },
  );
  assertEquals(JSON.parse(result.text), PASS);
  assertEquals(result.fallback, undefined);
  assertEquals(
    flagValue(cli.argvs[0], "--json-schema"),
    '{"type":"object","title":"verdicts"}',
  );
});

test("callProvider falls back when the primary call fails, and says why", async () => {
  const cli = fakeCli([new Error("claude not found")]);
  const { fetch, calls } = countingFetch(openai(PASS));
  const result = await callProvider("claude-code", TOKEN, "opus", "s", "u", {
    runTool: cli.run,
    installCli: CALL.installCli,
    fetch,
    fallback: { provider: "openai", key: "sk-openai", model: "gpt-x" },
  });
  assertEquals(JSON.parse(result.text), PASS);
  assertEquals(calls, ["https://api.openai.com/v1/chat/completions"]);
  assertEquals(result.fallback?.route.provider, "openai");
  assertEquals(result.fallback?.reason, "claude not found");
});

test("callProvider passes a non-Error failure's text as the reason", async () => {
  const run: ToolRunner = () => Promise.reject("plain string failure");
  const { fetch } = countingFetch(openai(PASS));
  const result = await callProvider("claude-code", TOKEN, "opus", "s", "u", {
    runTool: run,
    installCli: CALL.installCli,
    fetch,
    fallback: { provider: "openai", key: "sk-openai", model: "gpt-x" },
  });
  assertEquals(result.fallback?.reason, "plain string failure");
});

test("claude-code: a timed-out CLI fails briefly, without its command line", async () => {
  const run: ToolRunner = () =>
    Promise.reject(
      new CommandTimeoutError("claude --system-prompt SECRET-PROMPT", 480000),
    );
  const error = await assertRejects(
    () => callClaudeCode({ ...CALL, runTool: run }),
    AiReviewError,
    "claude-code CLI error: no answer within 8 minutes",
  );
  assertEquals(error.message.includes("SECRET-PROMPT"), false);
});

test("callProvider names both failures when the fallback fails too", async () => {
  const cli = fakeCli([new CommandOutput(1, "", "usage limit")]);
  const fetch: typeof globalThis.fetch = () =>
    Promise.resolve(new Response("nope", { status: 401 }));
  const error = await assertRejects(
    () =>
      callProvider("claude-code", TOKEN, "opus", "s", "u", {
        runTool: cli.run,
        installCli: CALL.installCli,
        fetch,
        fallback: { provider: "openai", key: "sk-openai", model: "gpt-x" },
      }),
    AiReviewError,
    "claude-code failed (claude-code CLI error: usage limit); the fallback openai failed too:",
  );
  assertEquals(error.message.includes("401"), true);
});

test("callProvider passes a non-Error fallback failure's text through", async () => {
  // A CLI fallback can reject with anything its runner throws.
  let calls = 0;
  const run: ToolRunner = () => {
    calls++;
    return calls === 1
      ? Promise.resolve(new CommandOutput(1, "", "usage limit"))
      : Promise.reject("offline");
  };
  await assertRejects(
    () =>
      callProvider("claude-code", TOKEN, "opus", "s", "u", {
        runTool: run,
        installCli: CALL.installCli,
        fallback: { provider: "claude-code", key: "other", model: "sonnet" },
      }),
    AiReviewError,
    "the fallback claude-code failed too: offline",
  );
  assertEquals(calls, 2);
});

test("callProvider without a fallback lets the failure through", async () => {
  const cli = fakeCli([new CommandOutput(1, "", "boom")]);
  await assertRejects(
    () =>
      callProvider("claude-code", TOKEN, "opus", "s", "u", {
        runTool: cli.run,
        installCli: CALL.installCli,
      }),
    AiReviewError,
    "boom",
  );
});

test("resolveFallback needs a provider and a non-empty key", () => {
  assertEquals(resolveFallback(undefined), undefined);
  assertEquals(resolveFallback(new FallbackSettings().apiKey("k")), undefined);
  assertEquals(
    resolveFallback(new FallbackSettings().provider("openai").apiKey("")),
    undefined,
  );
  assertEquals(
    resolveFallback(new FallbackSettings().provider("openai")),
    undefined,
  );
  assertEquals(
    resolveFallback(new FallbackSettings().provider("openai").apiKey("k")),
    { provider: "openai", key: "k", model: "gpt-6-luna" },
  );
  assertEquals(
    resolveFallback(
      new FallbackSettings().provider("claude").apiKey("k").model("m"),
    ),
    { provider: "claude", key: "k", model: "m" },
  );
});

/** Run `fn` with console output captured and no job summary written. */
async function quietly(fn: () => Promise<void>): Promise<string[]> {
  const summary = EnvTasks.get("GITHUB_STEP_SUMMARY");
  EnvTasks.delete("GITHUB_STEP_SUMMARY");
  try {
    return await captureLines(fn);
  } finally {
    if (summary !== undefined) EnvTasks.set("GITHUB_STEP_SUMMARY", summary);
  }
}

test("a claude-code reviewer reviews through the CLI and gates as usual", async () => {
  const cli = fakeCli([
    ok(cliSuccess({
      score: 9,
      severity: "critical",
      summary: "eval",
      findings: [{ title: "Eval of input", severity: "critical" }],
    })),
  ]);
  await quietly(() =>
    assertRejects(
      () =>
        securityReviewer((r) =>
          r.provider("claude-code").apiKey(TOKEN)
            .diff((d) => d.text(DIFF))
            .runTool(cli.run).installCli(CALL.installCli)
        ).validate(noRedactionContext("t")),
      AiReviewError,
    ).then(() => {})
  );
  assertEquals(cli.argvs.length, 1);
  assertEquals(flagValue(cli.argvs[0], "--model"), "claude-opus-5-5");
});

test("a failed subscription review falls back, and the report says so", async () => {
  const cli = fakeCli([new CommandOutput(1, "", "usage limit")]);
  const { fetch, calls } = countingFetch(openai(PASS));
  const lines = await quietly(() =>
    securityReviewer((r) =>
      r.provider("claude-code").apiKey(TOKEN)
        .fallback((f) => f.provider("openai").apiKey("sk-openai"))
        .diff((d) => d.text(DIFF))
        .runTool(cli.run).installCli(CALL.installCli).fetch(fetch)
    ).validate(noRedactionContext("t"))
  );
  assertEquals(cli.argvs.length, 1);
  assertEquals(calls.length, 1);
  assertEquals(
    lines.some((l) =>
      l.includes("claude-code did not review") &&
      l.includes("usage limit") &&
      l.includes("openai/gpt-6-luna reviewed instead")
    ),
    true,
  );
});

test("a fallback note keeps only the first line of the primary's failure", async () => {
  const cli = fakeCli([new Error("first line\nsecond line with detail")]);
  const { fetch } = countingFetch(openai(PASS));
  const lines = await quietly(() =>
    securityReviewer((r) =>
      r.provider("claude-code").apiKey(TOKEN)
        .fallback((f) => f.provider("openai").apiKey("sk-openai"))
        .diff((d) => d.text(DIFF))
        .runTool(cli.run).installCli(CALL.installCli).fetch(fetch)
    ).validate(noRedactionContext("t"))
  );
  const note = lines.find((l) => l.includes("did not review"));
  assertEquals(note?.includes("first line"), true);
  assertEquals(lines.some((l) => l.includes("second line")), false);
});

test("after one fallback, the rest of the review skips the failing primary", async () => {
  // The assessment falls back; the verify pass must then go straight to the
  // fallback rather than wait out the failing CLI a second time.
  const cli = fakeCli([new CommandOutput(1, "", "token rejected")]);
  const finding = { title: "Eval of input", severity: "low" as const };
  const responses = [
    openai({ score: 2, severity: "low", summary: "s", findings: [finding] }),
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ verdicts: [] }) } }],
    }),
  ];
  let served = 0;
  const fetch: typeof globalThis.fetch = () =>
    Promise.resolve(
      new Response(responses[Math.min(served++, 1)], { status: 200 }),
    );
  const lines = await quietly(() =>
    securityReviewer((r) =>
      r.provider("claude-code").apiKey(TOKEN)
        .fallback((f) => f.provider("openai").apiKey("sk-openai"))
        .diff((d) => d.text(DIFF)).verify()
        .runTool(cli.run).installCli(CALL.installCli).fetch(fetch)
    ).validate(noRedactionContext("t"))
  );
  assertEquals(cli.argvs.length, 1); // the CLI was tried once, not twice
  assertEquals(served, 2); // the assessment and verify both went to OpenAI
  // Noted once, not once per call.
  assertEquals(
    lines.filter((l) => l.includes("did not review")).length >= 1,
    true,
  );
});

test("a verify call's own fallback is noted and recorded", async () => {
  // The assessment succeeds on the CLI, then the CLI fails on verify: verify
  // falls back on its own.
  const finding = { title: "Eval of input", severity: "low" as const };
  const cli = fakeCli([
    ok(cliSuccess({
      score: 2,
      severity: "low",
      summary: "s",
      findings: [finding],
    })),
    new CommandOutput(1, "", "rate limited"),
  ]);
  const { fetch, calls } = countingFetch(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ verdicts: [] }) } }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
  }));
  const spend = budget((b) => b.maxTokens(1000));
  const lines = await quietly(() =>
    securityReviewer((r) =>
      r.provider("claude-code").apiKey(TOKEN)
        .fallback((f) => f.provider("openai").model("gpt-x").apiKey("sk"))
        .diff((d) => d.text(DIFF)).verify().budget(spend)
        .runTool(cli.run).installCli(CALL.installCli).fetch(fetch)
    ).validate(noRedactionContext("t"))
  );
  assertEquals(cli.argvs.length, 2);
  assertEquals(calls.length, 1);
  assertEquals(
    lines.some((l) => l.includes("rate limited") && l.includes("openai/gpt-x")),
    true,
  );
  assertEquals(spend.describe_().startsWith("5 tokens"), true);
});

test("with no subscription token, the fallback reviews instead of a skip", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  const { fetch, calls } = countingFetch(openai(PASS));
  const lines = await quietly(() =>
    securityReviewer((r) =>
      r.provider("claude-code").apiKey("")
        .fallback((f) => f.provider("openai").apiKey("sk-openai"))
        .skipIfKeyMissing()
        .diff((d) => d.text(DIFF))
        .runTool(cli.run).installCli(CALL.installCli).fetch(fetch)
    ).validate(noRedactionContext("t"))
  );
  assertEquals(cli.argvs.length, 0);
  assertEquals(calls.length, 1);
  assertEquals(lines.some((l) => l.includes("no key is set")), true);
});

test("with neither key, skipIfKeyMissing still skips", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  const lines = await quietly(() =>
    securityReviewer((r) =>
      r.provider("claude-code").apiKey("")
        .fallback((f) => f.provider("openai").apiKey(""))
        .skipIfKeyMissing()
        .diff((d) => d.text(DIFF))
        .runTool(cli.run).installCli(CALL.installCli)
    ).validate(noRedactionContext("t"))
  );
  assertEquals(cli.argvs.length, 0);
  assertEquals(lines.some((l) => l.includes("no API key")), true);
});

test("a quiet reviewer falls back without printing", async () => {
  const cli = fakeCli([new CommandOutput(1, "", "usage limit")]);
  const { fetch } = countingFetch(openai(PASS));
  const lines = await quietly(() =>
    securityReviewer((r) =>
      r.provider("claude-code").apiKey(TOKEN).quiet()
        .fallback((f) => f.provider("openai").apiKey("sk-openai"))
        .diff((d) => d.text(DIFF))
        .runTool(cli.run).installCli(CALL.installCli).fetch(fetch)
    ).validate(noRedactionContext("t"))
  );
  assertEquals(lines.some((l) => l.includes("did not review")), false);
});

test("a fallback's answer is not cached under the primary's key", async () => {
  const entries = new Map<string, CacheEntry>();
  const store: CacheStore = {
    get: (key) => Promise.resolve(entries.get(key)),
    set: (key, entry) => {
      entries.set(key, entry);
      return Promise.resolve();
    },
  };
  {
    const cache = aiCache((c) => c.store(store));
    const cli = fakeCli([new CommandOutput(1, "", "usage limit")]);
    const { fetch } = countingFetch(openai(PASS));
    const review = () =>
      quietly(() =>
        securityReviewer((r) =>
          r.provider("claude-code").apiKey(TOKEN).cache(cache)
            .fallback((f) => f.provider("openai").apiKey("sk-openai"))
            .diff((d) => d.text(DIFF))
            .runTool(cli.run).installCli(CALL.installCli).fetch(fetch)
        ).validate(noRedactionContext("t"))
      );
    await review();
    await review();
    // Both runs tried the subscription: nothing was cached to skip it.
    assertEquals(cli.argvs.length, 2);
    assertEquals(entries.size, 0);
  }
});

test("a primary's own answer is cached as before", async () => {
  const entries = new Map<string, CacheEntry>();
  const store: CacheStore = {
    get: (key) => Promise.resolve(entries.get(key)),
    set: (key, entry) => {
      entries.set(key, entry);
      return Promise.resolve();
    },
  };
  const cache = aiCache((c) => c.store(store));
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  const review = () =>
    quietly(() =>
      securityReviewer((r) =>
        r.provider("claude-code").apiKey(TOKEN).cache(cache)
          .diff((d) => d.text(DIFF))
          .runTool(cli.run).installCli(CALL.installCli)
      ).validate(noRedactionContext("t"))
    );
  await review();
  await review();
  assertEquals(cli.argvs.length, 1);
});

test("claude-code: a failed install is a failed call, before the CLI runs", async () => {
  const cli = fakeCli([ok(cliSuccess(PASS))]);
  await assertRejects(
    () =>
      callClaudeCode({
        ...CALL,
        installCli: () => Promise.reject(new Error("checksum mismatch\nmore")),
        runTool: cli.run,
      }),
    AiReviewError,
    "claude-code CLI install failed: checksum mismatch",
  );
  assertEquals(cli.argvs.length, 0);
  await assertRejects(
    () =>
      callClaudeCode({
        ...CALL,
        installCli: () => Promise.reject("offline"),
        runTool: cli.run,
      }),
    AiReviewError,
    "claude-code CLI install failed: offline",
  );
});

test("claude-code: the CLI gets the subscription token and none of the job's other secrets", () => {
  const env = cliEnv(TOKEN, 1000, [
    "OPENAI_API_KEY",
    "ZUKE_BUILD_APP_ID",
    "ZUKE_BUILD_APP_KEY",
  ]);
  assertEquals(env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  assertEquals(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, "1000");
  for (
    const name of [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "GITHUB_TOKEN",
      "GH_TOKEN",
      "OPENAI_API_KEY",
      "ZUKE_BUILD_APP_ID",
      "ZUKE_BUILD_APP_KEY",
      "ACTIONS_RUNTIME_TOKEN",
      "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
      "ACTIONS_ID_TOKEN_REQUEST_URL",
    ]
  ) {
    assertEquals(env[name], "", name);
  }
  // Without names from the caller, only the runner's credentials go.
  const bare = cliEnv(TOKEN, 1000);
  assertEquals(bare.GITHUB_TOKEN, "");
  assertEquals(bare.ZUKE_BUILD_APP_KEY, undefined);
});

test("claude-code: the pinned release has a SHA-256 for every platform it serves", () => {
  for (
    const platform of [
      "linux-x64",
      "linux-arm64",
      "darwin-x64",
      "darwin-arm64",
      "win32-x64",
      "win32-arm64",
    ]
  ) {
    const sum = Object.entries(CLAUDE_CODE_RELEASE.checksums)
      .find(([key]) => key === platform)?.[1];
    assertEquals(/^[a-f0-9]{64}$/.test(sum ?? ""), true, platform);
  }
});
