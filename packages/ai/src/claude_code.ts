// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The `claude-code` transport: one review call through the Claude Code CLI
 * (`claude --print`), so it runs on a Claude subscription rather than on API
 * credits.
 *
 * A subscription's long-lived token (`claude setup-token`) is for Claude Code
 * itself, not for the Messages API, which is why this provider runs the CLI
 * instead of reusing the `claude` provider's HTTP call. The call is shaped to
 * be the same review the HTTP providers make:
 *
 * - `--system-prompt` **replaces** Claude Code's own system prompt, so the
 *   model sees the reviewer's prompt and nothing else of the agent's;
 * - `--json-schema` enforces the same schema `output_config.format` does;
 * - `--tools ""` leaves the model no tools, and `--safe-mode` loads none of the
 *   checkout's CLAUDE.md, hooks, skills, plugins or MCP servers — a pull
 *   request cannot reach the reviewer through the repository it changes;
 * - the prompt goes on stdin, never on the command line, and the token reaches
 *   the CLI in its environment, never in argv.
 *
 * @module
 */

import { ClaudeRunSettings, ClaudeTasks } from "@zuke/claude";
import { type CommandOutput, CommandTimeoutError } from "@zuke/core/shell";
import type { ToolSettings } from "@zuke/core/tooling";
import { AiReviewError } from "./errors.ts";
import type { ProviderResult } from "./provider.ts";
import { dig } from "./json.ts";
import { firstLine, messageOf, SNIPPET_MAX } from "./text.ts";
import type { Effort, Usage } from "./types.ts";
import { buildUsage, num } from "./usage.ts";

/**
 * Runs a configured tool and returns its output: `settings.run()` in
 * production, a fake in tests (the seam that keeps them hermetic).
 */
export type ToolRunner = (settings: ToolSettings) => Promise<CommandOutput>;

/** What one `claude-code` call needs. */
export interface ClaudeCodeCall {
  /** The subscription token, from `claude setup-token`. */
  token: string;
  /** The model name or alias. */
  model: string;
  /** The system prompt, replacing Claude Code's own. */
  system: string;
  /** The user prompt, written to the CLI's stdin. */
  user: string;
  /** The JSON schema the answer must satisfy. */
  schema: Record<string, unknown>;
  /** Max output tokens, passed as `CLAUDE_CODE_MAX_OUTPUT_TOKENS`. */
  maxTokens: number;
  /** The effort level, when one is set. */
  effort?: Effort;
  /** How to run the CLI (test seam). */
  runTool?: ToolRunner;
  /** How to install the CLI and find its path (test seam). */
  installCli?: CliInstaller;
  /**
   * Environment variables to blank for the CLI: the build's other secrets,
   * such as the fallback's key or the comment token, which it has no use for.
   */
  withheldEnv?: readonly string[];
}

/**
 * Installs the Claude Code CLI and resolves to the binary's path:
 * {@link ClaudeTasks.install} of the pinned release in production, a fake in
 * tests.
 */
export type CliInstaller = () => Promise<string>;

/**
 * The Claude Code CLI release the provider installs, with the SHA-256 of each
 * platform's binary as the release's manifest records it. Pinned here, so the
 * download is checked against a hash this package ships rather than one
 * fetched from the download host, and every review runs the same CLI.
 */
export const CLAUDE_CODE_RELEASE = {
  version: "2.1.337",
  checksums: {
    "darwin-arm64":
      "75b51a9f6ec341865954479a8ea2096e4831222816712b51bb32ace1ee45657f",
    "darwin-x64":
      "c42fbaf51be2563b983cc7ec7926688fa1dc994857c1c550220b0099fcdf4d8f",
    "linux-arm64":
      "1159d8c5981163c3c988f8f543f0314ae2decee19d9c97926bad203ce93fb5ca",
    "linux-x64":
      "e102f5752019657477a0f39f9c8eed2bab7bf99e6adbbe4be10f939a8990e282",
    "win32-arm64":
      "09e6e34667b9e6454ae6fb09c36c133a93f2253182f649c3e7951d16abb785ff",
    "win32-x64":
      "22c67de30d21ccd540329b9c81d045f023338be79ebfbce700be8656bae44a9a",
  },
} satisfies { version: string; checksums: Record<string, string> };

/** The pinned install, once per process: a review makes several calls. */
let installed: Promise<string> | undefined;

/** Install the pinned release, through the typed `ClaudeTasks.install`. */
function installPinned(): Promise<string> {
  installed ??= ClaudeTasks.install((s) =>
    s.version(CLAUDE_CODE_RELEASE.version)
      .checksums(CLAUDE_CODE_RELEASE.checksums)
  ).then(String, (error: unknown) => {
    // A failed install is retried by the next call, not remembered.
    installed = undefined;
    throw error;
  });
  return installed;
}

/**
 * The CLI's path, installing it when needed. An install that fails is a
 * failed call, which a reviewer with a fallback answers on its fallback.
 */
async function cliPath(install: CliInstaller): Promise<string> {
  try {
    return await install();
  } catch (error) {
    throw new AiReviewError(
      `claude-code CLI install failed: ${
        firstLine(messageOf(error), SNIPPET_MAX)
      }`,
    );
  }
}

/**
 * Kill a CLI call that outlives this: a call that hangs is a failed one. The
 * CLI does not exit on a rejected token — it waits for a rotated one — so this
 * is also what turns a revoked subscription token into a failure the fallback
 * can answer. The limit is per call; the reviewer pays it at most once per
 * review, because after a failure the rest of the review goes to the fallback.
 */
const CLI_TIMEOUT_MS = 8 * 60 * 1000;

/**
 * Credentials every CI runner may hand a job, blanked for the CLI: it needs the
 * subscription token and nothing else. The build's own secrets differ from one
 * project to the next, so the caller names those
 * ({@link ClaudeCodeCall.withheldEnv}); these are only the ones a runner sets.
 */
const RUNNER_CREDENTIALS: readonly string[] = [
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "ACTIONS_RUNTIME_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_URL",
];

/**
 * The environment the CLI runs with. Credentials that would take precedence
 * over the subscription token are blanked, so a stray `ANTHROPIC_API_KEY` in
 * the job cannot quietly turn a subscription review into an API-billed one,
 * and so are the runner's credentials and the `withheld` variables the caller
 * names: the CLI is handed no secret but its own.
 */
export function cliEnv(
  token: string,
  maxTokens: number,
  withheld: readonly string[] = [],
): Record<string, string> {
  return {
    ...Object.fromEntries(
      [...RUNNER_CREDENTIALS, ...withheld].map((name) => [name, ""]),
    ),
    CLAUDE_CODE_OAUTH_TOKEN: token,
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_AUTH_TOKEN: "",
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxTokens),
    // No telemetry, error reporting or update checks: the review needs the
    // API host alone, which is all a blocking egress policy lets through.
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
}

/**
 * The call's token usage. Input counts the cached and cache-written tokens
 * too: they are all input the model read, and leaving them out would make a
 * cached review look nearly free against the budget.
 */
function readUsage(data: unknown): Usage | undefined {
  const input = [
    num(dig(data, "usage", "input_tokens")),
    num(dig(data, "usage", "cache_creation_input_tokens")),
    num(dig(data, "usage", "cache_read_input_tokens")),
  ].filter((n) => n !== undefined);
  return buildUsage(
    input.length > 0 ? input.reduce((a, b) => a + b, 0) : undefined,
    num(dig(data, "usage", "output_tokens")),
    undefined,
  );
}

/** Parse the CLI's stdout as JSON, or `undefined` when it is not. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Why a CLI run failed, from its JSON result when it printed one. */
function failureReason(output: CommandOutput, data: unknown): string {
  const result = dig(data, "result");
  if (typeof result === "string" && result.trim() !== "") {
    return firstLine(result, SNIPPET_MAX);
  }
  const subtype = dig(data, "subtype");
  if (typeof subtype === "string") return subtype;
  const stderr = firstLine(output.stderr, SNIPPET_MAX);
  return stderr !== "" ? stderr : `exit ${output.code}`;
}

/**
 * Run the CLI, turning a timeout into a short error. The timeout's own message
 * quotes the whole command line — the reviewer's system prompt and schema —
 * and the error reaches the report as the fallback's reason.
 */
async function run(
  runTool: ToolRunner,
  settings: ClaudeRunSettings,
): Promise<CommandOutput> {
  try {
    return await runTool(settings);
  } catch (error) {
    if (error instanceof CommandTimeoutError) {
      throw new AiReviewError(
        `claude-code CLI error: no answer within ${
          CLI_TIMEOUT_MS / 60_000
        } minutes`,
      );
    }
    throw error;
  }
}

/**
 * Run one review call through `claude --print` and return the answer's JSON
 * text and token usage — the same {@link ProviderResult}-shaped pair the HTTP
 * providers return, so everything downstream is provider-agnostic.
 */
export async function callClaudeCode(
  call: ClaudeCodeCall,
): Promise<Pick<ProviderResult, "text" | "usage">> {
  const tool = await cliPath(call.installCli ?? installPinned);
  const settings = new ClaudeRunSettings()
    .toolPath(tool)
    .stdinPrompt(call.user)
    .systemPrompt(call.system)
    .jsonSchema(JSON.stringify(call.schema))
    .outputFormat("json")
    .model(call.model)
    .tools()
    .safeMode()
    // No user, project or local settings: a checkout's .claude/settings.json
    // cannot set the CLI's env, an apiKeyHelper, or permissions for the call.
    .settingSources()
    .strictMcpConfig()
    .noSessionPersistence()
    .env(cliEnv(call.token, call.maxTokens, call.withheldEnv))
    .quiet()
    .noThrow()
    .killAfter(CLI_TIMEOUT_MS);
  if (call.effort !== undefined) settings.effort(call.effort);
  const output = await run(call.runTool ?? ((s) => s.run()), settings);
  const data = parseJson(output.stdout);
  if (output.code !== 0 || dig(data, "is_error") === true) {
    throw new AiReviewError(
      `claude-code CLI error: ${failureReason(output, data)}`,
    );
  }
  if (dig(data, "stop_reason") === "refusal") {
    throw new AiReviewError("the model refused the request");
  }
  const structured = dig(data, "structured_output");
  if (typeof structured !== "object" || structured === null) {
    throw new AiReviewError(
      "claude-code CLI error: the response carried no structured output",
    );
  }
  return { text: JSON.stringify(structured), usage: readUsage(data) };
}
