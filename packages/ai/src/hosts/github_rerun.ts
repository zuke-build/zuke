// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Re-run a same-repository pull request's own review, from the job a review
 * command started. That re-run is the review: it posts one assessment and
 * sets the `AI review` check the pull request shows, so a passing verdict
 * turns a red check green with no push.
 *
 * This was a shell step in the generated workflow, `gh` and `jq` in YAML. It
 * runs in the reviewers' preflight now, as typed code with tests, and the
 * workflow only calls `./zuke`.
 *
 * @module
 */

import { FileTasks } from "@zuke/core";
import { parsePullNumber, REVIEW_PR_ENV } from "../diff.ts";
import { dig } from "../json.ts";
import { githubHeaders } from "./github.ts";
import type { EnvReader } from "./types.ts";

/**
 * Set to `true` on the command job's preflight step when the pull request's
 * own review can stand in for this job's: the generator sets it only when the
 * push job holds every secret the command adds.
 */
export const REVIEW_RERUN_ENV = "ZUKE_REVIEW_RERUN";

/**
 * The step output a re-run sets, `rerun=true`, which the generated review step
 * skips on: the re-run is the review.
 */
export const RERUN_OUTPUT = "rerun";

/** The GitHub REST API origin. */
const API = "https://api.github.com";

/** An `owner/name` repository slug, as GitHub spells one. */
const REPO_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** A workflow file name, the only part of the ref the runs API takes. */
const WORKFLOW_FILE = /^[A-Za-z0-9_.-]+\.ya?ml$/;

/** A commit SHA as the API reports one. */
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * The workflow file this run belongs to, from `GITHUB_WORKFLOW_REF`
 * (`owner/name/.github/workflows/ai-review.yml@refs/heads/main`), or
 * `undefined` when the ref is not one of this repository's workflows.
 */
export function workflowFileOf(
  ref: string | undefined,
  repo: string,
): string | undefined {
  if (ref === undefined || !ref.startsWith(`${repo}/`)) return undefined;
  const path = ref.slice(repo.length + 1).split("@")[0] ?? "";
  const file = path.slice(path.lastIndexOf("/") + 1);
  return WORKFLOW_FILE.test(file) ? file : undefined;
}

/** GET `url` as JSON, or `undefined` for any failure. */
async function getJson(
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

/**
 * The id of the `pull_request` run to re-run: the first completed run of
 * `workflow` for commit `sha` whose own head repository is `repo` and that
 * lists pull request `pull`. A fork's run sharing the commit, or another
 * pull request's run from the same branch, is never picked.
 */
async function ownRun(
  repo: string,
  workflow: string,
  pull: number,
  sha: string,
  token: string,
  doFetch: typeof fetch,
): Promise<number | undefined> {
  const listing = await getJson(
    `${API}/repos/${repo}/actions/workflows/${workflow}/runs` +
      `?event=pull_request&status=completed&head_sha=${sha}&per_page=100`,
    token,
    doFetch,
  );
  const runs = dig(listing, "workflow_runs");
  if (!Array.isArray(runs)) return undefined;
  for (const run of runs) {
    const id = dig(run, "id");
    const pulls = dig(run, "pull_requests");
    if (
      typeof id === "number" &&
      dig(run, "head_sha") === sha &&
      dig(run, "head_repository", "full_name") === repo &&
      Array.isArray(pulls) &&
      pulls.some((p) => dig(p, "number") === pull)
    ) {
      return id;
    }
  }
  return undefined;
}

/**
 * Add `rerun=true` to the step's `GITHUB_OUTPUT` file, keeping what is there.
 * A run with no such file, a local one, has no step to tell.
 */
async function recordRerun(output: string | undefined): Promise<void> {
  if (output === undefined || output === "") return;
  const before = await FileTasks.exists(output)
    ? await FileTasks.readText(output)
    : "";
  await FileTasks.writeText(output, `${before}${RERUN_OUTPUT}=true\n`);
}

/**
 * The re-run for a comment-started run: `undefined` when the run was not
 * started for a pull request or {@link REVIEW_RERUN_ENV} is not `true`,
 * otherwise a function that re-runs the pull request's own review with
 * `token`, sets the step's `rerun=true` output, and answers whether GitHub
 * accepted it.
 * It answers `false`, never throws, for a fork's pull request, a run it
 * cannot find, a workflow ref it cannot read, or any API failure: the job then
 * reviews the pull request itself. The head repository and commit are read
 * from GitHub's record of the pull request, never from the comment.
 */
export function rerunGithubReview(
  env: EnvReader,
): ((token: string, doFetch: typeof fetch) => Promise<boolean>) | undefined {
  if (env(REVIEW_RERUN_ENV) !== "true") return undefined;
  const pull = parsePullNumber(env(REVIEW_PR_ENV) ?? "");
  if (pull === undefined) return undefined;
  const repo = env("GITHUB_REPOSITORY") ?? "";
  const workflow = workflowFileOf(env("GITHUB_WORKFLOW_REF"), repo);
  return async (token, doFetch) => {
    if (!REPO_SLUG.test(repo) || workflow === undefined || token === "") {
      return false;
    }
    try {
      const pr = await getJson(
        `${API}/repos/${repo}/pulls/${pull}`,
        token,
        doFetch,
      );
      const sha = dig(pr, "head", "sha");
      if (dig(pr, "head", "repo", "full_name") !== repo) return false;
      if (typeof sha !== "string" || !COMMIT_SHA.test(sha)) return false;
      const id = await ownRun(repo, workflow, pull, sha, token, doFetch);
      if (id === undefined) return false;
      const response = await doFetch(
        `${API}/repos/${repo}/actions/runs/${id}/rerun`,
        { method: "POST", headers: githubHeaders(token) },
      );
      await response.body?.cancel();
      if (!response.ok) return false;
      await recordRerun(env("GITHUB_OUTPUT"));
      return true;
    } catch {
      return false;
    }
  };
}
