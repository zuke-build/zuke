// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The command run's re-run of a pull request's own review
 * (`hosts/github_rerun.ts`), against a fake GitHub: which run it re-runs, if
 * any, that a fork's pull request or a run of another pull request is never
 * picked, and that every failure answers `false` so the job reviews itself.
 * These are the scenarios the generated workflow's shell step was tested
 * for, now that the build does the re-run in code.
 *
 * @module
 */

import { FileTasks } from "@zuke/core";
import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertRejects } from "../../../tests/_assert.ts";
import { withTemp } from "../../../tests/_temp.ts";
import {
  rerunGithubReview,
  workflowFileOf,
} from "../src/hosts/github_rerun.ts";

const REPO = "zuke-build/zuke";
const SHA = "a".repeat(40);
const API = "https://api.github.com/repos/zuke-build/zuke";

/** A workflow run as the Actions API lists it. */
function run(
  id: number,
  repo: string,
  pulls: number[],
  sha = SHA,
): Record<string, unknown> {
  return {
    id,
    head_sha: sha,
    head_repository: { full_name: repo },
    pull_requests: pulls.map((number) => ({ number })),
  };
}

/** A fake GitHub that answers the pull request and the runs, and records calls. */
function fakeGithub(options: {
  head?: string | null;
  sha?: string;
  runs?: unknown;
  rerun?: number;
  failPull?: boolean;
}) {
  const calls: string[] = [];
  const fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (method === "POST") {
      return Promise.resolve(
        new Response(null, { status: options.rerun ?? 201 }),
      );
    }
    if (url === `${API}/pulls/62`) {
      if (options.failPull === true) {
        return Promise.resolve(new Response("no", { status: 404 }));
      }
      const head = options.head === null
        ? { sha: options.sha ?? SHA, repo: null }
        : {
          sha: options.sha ?? SHA,
          repo: { full_name: options.head ?? REPO },
        };
      return Promise.resolve(new Response(JSON.stringify({ head })));
    }
    if (url.startsWith(`${API}/actions/workflows/ai-review.yml/runs?`)) {
      return Promise.resolve(
        new Response(JSON.stringify({ workflow_runs: options.runs ?? [] })),
      );
    }
    return Promise.reject(new Error(`unexpected call ${url}`));
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

/** The env of the command job's preflight step, with `overrides`. */
function envOf(overrides: Record<string, string | undefined> = {}) {
  const values: Record<string, string | undefined> = {
    ZUKE_REVIEW_RERUN: "true",
    ZUKE_REVIEW_PR: "62",
    GITHUB_REPOSITORY: REPO,
    GITHUB_WORKFLOW_REF:
      `${REPO}/.github/workflows/ai-review.yml@refs/heads/master`,
    ...overrides,
  };
  return (name: string) => values[name];
}

/** Run the re-run with `github`, answering what it returned. */
async function rerun(
  github: ReturnType<typeof fakeGithub>,
  overrides: Record<string, string | undefined> = {},
  token = "job-token",
): Promise<boolean | undefined> {
  const fn = rerunGithubReview(envOf(overrides));
  return fn === undefined ? undefined : await fn(token, github.fetch);
}

test("rerun: this pull request's own completed run for its head is re-run", async () => {
  const github = fakeGithub({ runs: [run(7, REPO, [62])] });
  assertEquals(await rerun(github), true);
  assertEquals(github.calls, [
    `GET ${API}/pulls/62`,
    `GET ${API}/actions/workflows/ai-review.yml/runs` +
    `?event=pull_request&status=completed&head_sha=${SHA}&per_page=100`,
    `POST ${API}/actions/runs/7/rerun`,
  ]);
});

test("rerun: a fork's pull request, or a deleted fork, is not re-run", async () => {
  for (const head of ["someone/zuke", null]) {
    const github = fakeGithub({ head, runs: [run(7, REPO, [62])] });
    assertEquals(await rerun(github), false);
    assertEquals(github.calls, [`GET ${API}/pulls/62`]);
  }
});

test("rerun: a fork's run sharing the commit, another pull request's run, or another commit's run is never picked", async () => {
  const github = fakeGithub({
    runs: [
      run(1, "someone/zuke", [62]),
      run(2, REPO, [63]),
      run(3, REPO, [62], "b".repeat(40)),
      { id: "4", head_sha: SHA, head_repository: { full_name: REPO } },
      run(5, REPO, [62]),
    ],
  });
  assertEquals(await rerun(github), true);
  assertEquals(github.calls.at(-1), `POST ${API}/actions/runs/5/rerun`);
});

test("rerun: no run, a refused re-run or a failed read answers false", async () => {
  for (
    const github of [
      fakeGithub({ runs: [] }),
      fakeGithub({ runs: "not a list" }),
      fakeGithub({ runs: [run(7, REPO, [62])], rerun: 403 }),
      fakeGithub({ failPull: true }),
      fakeGithub({ sha: "not-a-sha", runs: [run(7, REPO, [62])] }),
    ]
  ) {
    assertEquals(await rerun(github), false);
  }
  // A transport that throws is a false, not a failed preflight.
  const throwing = {
    calls: [],
    fetch: (() => Promise.reject(new Error("down"))) as typeof fetch,
  };
  assertEquals(await rerun(throwing), false);
});

test("rerun: without a token, a repository or a workflow ref it calls nothing", async () => {
  for (
    const [overrides, token] of [
      [{}, ""],
      [{ GITHUB_REPOSITORY: "not a slug" }, "t"],
      [{ GITHUB_WORKFLOW_REF: undefined }, "t"],
      [{ GITHUB_WORKFLOW_REF: "other/repo/.github/workflows/x.yml@main" }, "t"],
    ] as const
  ) {
    const github = fakeGithub({ runs: [run(7, REPO, [62])] });
    assertEquals(await rerun(github, overrides, token), false);
    assertEquals(github.calls, []);
  }
});

test("rerun: nothing to do unless asked for a pull request", () => {
  assertEquals(
    rerunGithubReview(envOf({ ZUKE_REVIEW_RERUN: undefined })),
    undefined,
  );
  assertEquals(rerunGithubReview(envOf({ ZUKE_REVIEW_RERUN: "1" })), undefined);
  assertEquals(
    rerunGithubReview(envOf({ ZUKE_REVIEW_PR: undefined })),
    undefined,
  );
  assertEquals(rerunGithubReview(envOf({ ZUKE_REVIEW_PR: "x" })), undefined);
});

test("rerun: an accepted re-run adds rerun=true to the step's outputs", async () => {
  await withTemp(async (dir) => {
    const output = `${dir}/output`;
    await FileTasks.writeText(output, "earlier=1\n");
    const github = fakeGithub({ runs: [run(7, REPO, [62])] });
    assertEquals(await rerun(github, { GITHUB_OUTPUT: output }), true);
    assertEquals(await FileTasks.readText(output), "earlier=1\nrerun=true\n");
    // A file the step has not created yet is created.
    const fresh = `${dir}/fresh`;
    assertEquals(await rerun(github, { GITHUB_OUTPUT: fresh }), true);
    assertEquals(await FileTasks.readText(fresh), "rerun=true\n");
    // A refused re-run leaves the outputs alone.
    const refused = fakeGithub({ runs: [run(7, REPO, [62])], rerun: 500 });
    assertEquals(await rerun(refused, { GITHUB_OUTPUT: output }), false);
    assertEquals(await FileTasks.readText(output), "earlier=1\nrerun=true\n");
  });
});

test("rerun: an accepted re-run whose output cannot be written throws, never answers false", async () => {
  await withTemp(async (dir) => {
    const github = fakeGithub({ runs: [run(7, REPO, [62])] });
    // A directory where the output file should be: the write fails.
    await FileTasks.createDirectory(`${dir}/output`);
    await assertRejects(() =>
      rerun(github, { GITHUB_OUTPUT: `${dir}/output` })
    );
    assertEquals(github.calls.at(-1), `POST ${API}/actions/runs/7/rerun`);
  });
});

test("workflowFileOf: the file name of this repository's workflow ref", () => {
  assertEquals(
    workflowFileOf(
      `${REPO}/.github/workflows/ai-review.yml@refs/pull/1/merge`,
      REPO,
    ),
    "ai-review.yml",
  );
  assertEquals(
    workflowFileOf(`${REPO}/.github/workflows/review.yaml@main`, REPO),
    "review.yaml",
  );
  assertEquals(workflowFileOf(undefined, REPO), undefined);
  assertEquals(
    workflowFileOf("other/repo/.github/workflows/a.yml@x", REPO),
    undefined,
  );
  assertEquals(
    workflowFileOf(`${REPO}/.github/workflows/a b.yml@x`, REPO),
    undefined,
  );
  assertEquals(
    workflowFileOf(`${REPO}/.github/workflows/script.sh@x`, REPO),
    undefined,
  );
});
