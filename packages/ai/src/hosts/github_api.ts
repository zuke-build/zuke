// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The GitHub transport the GitHub host's modules share: the API origin, the
 * request headers, a GET that reads JSON, the pull request read and one
 * GraphQL call. A leaf of the host, so its modules import it rather than each
 * other.
 *
 * @module
 */

import { dig } from "../json.ts";
import { ensureOk } from "./types.ts";

/** The GitHub REST API origin. */
export const GITHUB_API = "https://api.github.com";

/** The REST URL of pull request `pull` in `owner`/`repo`. */
export function githubPullUrl(
  where: { owner: string; repo: string; pull: number },
): string {
  return `${GITHUB_API}/repos/${where.owner}/${where.repo}/pulls/${where.pull}`;
}

/** The request headers for a GitHub REST call. */
export function githubHeaders(token: string): Record<string, string> {
  return {
    "authorization": `Bearer ${token}`,
    "accept": "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "content-type": "application/json",
    "user-agent": "zuke-ai",
  };
}

/** GET `url` with `token` as JSON, or `undefined` for a response that is not OK. */
export async function getGithubJson(
  url: string,
  token: string,
  doFetch: typeof fetch,
): Promise<unknown> {
  const response = await doFetch(url, { headers: githubHeaders(token) });
  if (!response.ok) {
    await response.body?.cancel();
    return undefined;
  }
  return await response.json();
}

/** The pull request itself, as GitHub returns it; throws when unreadable. */
export async function readPull(
  context: { owner: string; repo: string; pull: number; token: string },
  doFetch: typeof fetch,
): Promise<unknown> {
  const response = await doFetch(githubPullUrl(context), {
    headers: githubHeaders(context.token),
  });
  await ensureOk(response, "GitHub");
  return await response.json();
}

/** The string at `path` in a pull request {@link readPull} returned. */
export function pullField(
  pull: unknown,
  ...path: [string, string]
): string | undefined {
  const value = dig(pull, ...path);
  return typeof value === "string" ? value : undefined;
}

/** The GitHub GraphQL endpoint. */
const GRAPHQL = "https://api.github.com/graphql";

/** What one GraphQL call came back with: its `data`, or why there is none. */
export interface GraphqlResult {
  /** The `data` payload, on success. */
  data?: unknown;
  /** Why the call failed, as a short host-derived string, on failure. */
  reason?: string;
}

/** Cap on the reason text kept from a failed GraphQL call. */
const MAX_REASON_LENGTH = 200;

/**
 * A GraphQL error's message as one bounded line: GitHub's messages are prose,
 * but they are still host output headed for a report, so newlines and length
 * are both capped.
 */
function reasonOf(message: string): string {
  const flat = message.replace(/\s+/g, " ").trim();
  return flat.length > MAX_REASON_LENGTH
    ? `${flat.slice(0, MAX_REASON_LENGTH)}…`
    : flat;
}

/**
 * Post one GraphQL request, returning the `data` payload — or the reason
 * there is none. GraphQL reports errors in a **200** response carrying a
 * non-empty `errors` array, so checking `response.ok` alone would read a
 * failed mutation as a success; the first error's message is what the caller
 * gets to show, since that is where GitHub says why (a token that may not
 * resolve threads, a thread that no longer exists). Never throws: a request
 * that fails to send is a reason too.
 */
export async function graphql(
  context: { token: string },
  doFetch: typeof fetch,
  query: string,
  variables: Record<string, unknown>,
): Promise<GraphqlResult> {
  try {
    const response = await doFetch(GRAPHQL, {
      method: "POST",
      headers: githubHeaders(context.token),
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { reason: `HTTP ${response.status}` };
    }
    const payload: unknown = await response.json();
    const errors = dig(payload, "errors");
    if (Array.isArray(errors) && errors.length > 0) {
      const message = dig(errors[0], "message");
      return {
        reason: typeof message === "string" && message !== ""
          ? reasonOf(message)
          : "GraphQL error",
      };
    }
    return { data: dig(payload, "data") };
  } catch (error) {
    return {
      reason: reasonOf(error instanceof Error ? error.message : String(error)),
    };
  }
}
