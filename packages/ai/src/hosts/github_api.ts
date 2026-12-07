// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The GitHub REST transport the GitHub host's modules share: the API origin,
 * the request headers and a GET that reads JSON. A leaf module, so the host's
 * modules import it rather than each other.
 *
 * @module
 */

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
