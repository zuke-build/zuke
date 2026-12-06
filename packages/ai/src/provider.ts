// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The transport layer: POST a prompt to a provider and return its raw text.
 * Each provider has its own endpoint, auth scheme, and response shape; the rest
 * of the package is provider-agnostic.
 *
 * @module
 */

import type { AnyParameter } from "@zuke/core";
import type { Effort, Provider, Usage } from "./types.ts";
import { callClaudeCode, type ToolRunner } from "./claude_code.ts";
import { AiReviewError } from "./errors.ts";
import { dig, expectString } from "./json.ts";
import { retryingFetch, type RetryOptions } from "./retry.ts";
import { ASSESSMENT_GEMINI_SCHEMA, ASSESSMENT_JSON_SCHEMA } from "./schema.ts";

/**
 * The API host each provider is reached at — the one place the endpoints are
 * named, so the generated workflow's egress allow-list and the calls it
 * permits cannot disagree.
 */
export const PROVIDER_HOSTS: Record<Provider, string> = {
  claude: "api.anthropic.com",
  openai: "api.openai.com",
  gemini: "generativelanguage.googleapis.com",
  "claude-code": "api.anthropic.com",
};

/** Default model per provider, used when `.model(...)` is not set. */
export const DEFAULT_MODELS: Record<Provider, string> = {
  claude: "claude-opus-5-5",
  openai: "gpt-6-luna",
  gemini: "gemini-3.8-flash",
  "claude-code": "claude-opus-5-5",
};

/**
 * The providers that run a local CLI rather than calling an HTTP API — the ones
 * a generated workflow must install a CLI for.
 */
export const CLI_PROVIDERS: ReadonlySet<Provider> = new Set(["claude-code"]);

/** Where a call is sent: a provider, its resolved key, and the model. */
export interface Route {
  /** The provider. */
  provider: Provider;
  /** The resolved API key or subscription token. */
  key: string;
  /** The model name. */
  model: string;
}

/** Options threaded through {@link callProvider}. */
export interface CallOptions {
  effort?: Effort;
  fetch?: typeof fetch;
  /** Retry-on-transient-failure knobs (see {@link RetryOptions}). */
  retry?: RetryOptions;
  /**
   * The structured-output schema to enforce. Defaults to the review
   * {@link ASSESSMENT_JSON_SCHEMA}; the fixer passes its own `Fix` schema. The
   * `gemini` variant is the OpenAPI-subset dialect Gemini's `responseSchema`
   * expects (no `additionalProperties`, `nullable` for optionals).
   */
  schema?: { json: Record<string, unknown>; gemini: Record<string, unknown> };
  /** Name for OpenAI's `json_schema` (cosmetic). Defaults to `"assessment"`. */
  schemaName?: string;
  /**
   * Max output tokens to request. Defaults to 16000: Claude's thinking counts
   * against it, and current Claude models always think.
   */
  maxTokens?: number;
  /** How a CLI provider's tool is run (test seam; `settings.run()` otherwise). */
  runTool?: ToolRunner;
  /**
   * Where to send the call when the primary one fails — a subscription out of
   * quota, a CLI that is missing or errors, an API that keeps failing after
   * its retries. Its answer is returned as the primary's would be, with
   * {@link ProviderResult.fallback} saying it stood in.
   */
  fallback?: Route;
}

/** A provider's raw text plus the token usage it reported, if any. */
export interface ProviderResult {
  /** The model's raw text content. */
  text: string;
  /** Token counts from the response, when the provider reported them. */
  usage?: Usage;
  /**
   * Set when the primary call failed and the fallback route answered: the
   * route that did, and why the primary failed.
   */
  fallback?: { route: Route; reason: string };
}

/** A finite number, or `undefined` for anything else. */
function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * Assemble a {@link Usage} from input/output/total counts, deriving the total
 * from input + output when the provider omits it. Returns `undefined` when no
 * count is present so callers can tell "not reported" from "zero".
 */
function buildUsage(
  input: number | undefined,
  output: number | undefined,
  total: number | undefined,
): Usage | undefined {
  const resolvedTotal = total ??
    (input !== undefined && output !== undefined ? input + output : undefined);
  if (
    input === undefined && output === undefined && resolvedTotal === undefined
  ) {
    return undefined;
  }
  return {
    ...(input !== undefined ? { inputTokens: input } : {}),
    ...(output !== undefined ? { outputTokens: output } : {}),
    ...(resolvedTotal !== undefined ? { totalTokens: resolvedTotal } : {}),
  };
}

/** Read the token usage from a provider response, normalising field names. */
function readUsage(data: unknown, provider: Provider): Usage | undefined {
  if (provider === "claude") {
    return buildUsage(
      num(dig(data, "usage", "input_tokens")),
      num(dig(data, "usage", "output_tokens")),
      undefined,
    );
  }
  if (provider === "openai") {
    return buildUsage(
      num(dig(data, "usage", "prompt_tokens")),
      num(dig(data, "usage", "completion_tokens")),
      num(dig(data, "usage", "total_tokens")),
    );
  }
  return buildUsage(
    num(dig(data, "usageMetadata", "promptTokenCount")),
    num(dig(data, "usageMetadata", "candidatesTokenCount")),
    num(dig(data, "usageMetadata", "totalTokenCount")),
  );
}

/** Resolve the API key from a parameter or literal string. */
export function resolveKey(
  apiKey: AnyParameter | string | undefined,
): string {
  if (apiKey === undefined) return "";
  if (typeof apiKey === "string") return apiKey;
  return apiKey.stringValue_() ?? "";
}

/** Throw an {@link AiReviewError} for a non-2xx response (key redacted). */
async function ensureOk(response: Response, provider: Provider): Promise<void> {
  if (!response.ok) {
    await response.body?.cancel();
    throw new AiReviewError(`${provider} API error: HTTP ${response.status}`);
  }
}

/**
 * Send the prompt to the provider and return its text and token usage; when
 * that fails and {@link CallOptions.fallback} names a route, send it there
 * instead and say so in the result.
 */
export async function callProvider(
  provider: Provider,
  key: string,
  model: string,
  system: string,
  user: string,
  options: CallOptions,
): Promise<ProviderResult> {
  const fallback = options.fallback;
  if (fallback === undefined) {
    return await callOne(provider, key, model, system, user, options);
  }
  try {
    return await callOne(provider, key, model, system, user, options);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const result = await callOne(
      fallback.provider,
      fallback.key,
      fallback.model,
      system,
      user,
      options,
    );
    return { ...result, fallback: { route: fallback, reason } };
  }
}

/** Send the prompt to one provider and return its text and token usage. */
async function callOne(
  provider: Provider,
  key: string,
  model: string,
  system: string,
  user: string,
  options: CallOptions,
): Promise<ProviderResult> {
  const doFetch = options.fetch ?? fetch;
  const jsonSchema = options.schema?.json ?? ASSESSMENT_JSON_SCHEMA;
  const geminiSchema = options.schema?.gemini ?? ASSESSMENT_GEMINI_SCHEMA;
  const schemaName = options.schemaName ?? "assessment";
  const maxTokens = options.maxTokens ?? 16000;
  if (provider === "claude-code") {
    return await callClaudeCode({
      token: key,
      model,
      system,
      user,
      schema: jsonSchema,
      maxTokens,
      ...(options.effort !== undefined ? { effort: options.effort } : {}),
      ...(options.runTool !== undefined ? { runTool: options.runTool } : {}),
    });
  }
  if (provider === "claude") {
    // `output_config.format` enforces the JSON shape server-side.
    const outputConfig: Record<string, unknown> = {
      format: { type: "json_schema", schema: jsonSchema },
    };
    if (options.effort !== undefined) outputConfig.effort = options.effort;
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
      output_config: outputConfig,
    };
    const url = `https://${PROVIDER_HOSTS.claude}/v1/messages`;
    const response = await retryingFetch(doFetch, url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
    }, options.retry);
    await ensureOk(response, provider);
    const data: unknown = await response.json();
    if (dig(data, "stop_reason") === "refusal") {
      throw new AiReviewError("the model refused the request");
    }
    // Current Claude models always think, and a thinking block comes before
    // the answer, so read the first text block rather than the first block.
    const content = dig(data, "content");
    const answer = Array.isArray(content)
      ? content.find((block) => dig(block, "type") === "text")
      : undefined;
    return {
      text: expectString(dig(answer, "text"), "the Claude response"),
      usage: readUsage(data, provider),
    };
  }
  if (provider === "openai") {
    const url = `https://${PROVIDER_HOSTS.openai}/v1/chat/completions`;
    const response = await retryingFetch(doFetch, url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        // Strict structured outputs enforce the JSON shape server-side.
        response_format: {
          type: "json_schema",
          json_schema: {
            name: schemaName,
            strict: true,
            schema: jsonSchema,
          },
        },
      }),
    }, options.retry);
    await ensureOk(response, provider);
    const data: unknown = await response.json();
    return {
      text: expectString(
        dig(data, "choices", 0, "message", "content"),
        "the OpenAI response",
      ),
      usage: readUsage(data, provider),
    };
  }
  // Send the key in a header, never the query string: a URL can leak into
  // access logs, proxies, and error messages, whereas the header does not.
  const url = `https://${PROVIDER_HOSTS.gemini}/v1beta/models/${model}` +
    ":generateContent";
  const response = await retryingFetch(doFetch, url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      // `responseSchema` enforces the JSON shape server-side.
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: geminiSchema,
      },
    }),
  }, options.retry);
  await ensureOk(response, provider);
  const data: unknown = await response.json();
  return {
    text: expectString(
      dig(data, "candidates", 0, "content", "parts", 0, "text"),
      "the Gemini response",
    ),
    usage: readUsage(data, provider),
  };
}
