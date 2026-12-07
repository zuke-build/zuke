// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: a review command's re-run through the CLI `main()`. The
 * command job's preflight step runs `./zuke review --preflight`; for an
 * admitted commenter on a same-repository pull request the reviewers re-run
 * the pull request's own review there, in the build's code, set the step's
 * `rerun` output, and run no target. A run they cannot find falls through:
 * no output, so the job's review step reviews the pull request itself.
 */

import { test } from "../_testing.ts";
import { assertEquals } from "../_assert.ts";
import { Build, FileTasks, target } from "../../packages/core/mod.ts";
import { securityReviewer } from "../../packages/ai/mod.ts";
import { runCli } from "./_harness.ts";
import { withEnv } from "../_env.ts";
import { withTemp } from "../_temp.ts";
import { fakeReactions } from "../support/ai/_reactions.ts";

const API = "https://api.github.com/repos/zuke-build/zuke";
const SHA = "d".repeat(40);

/** A fake GitHub admitting `maintainer`, listing `runs` for the head. */
function github(runs: unknown[]) {
  const reactions = fakeReactions();
  const reruns: string[] = [];
  const fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const reaction = reactions.handle(url, init);
    if (reaction !== undefined) return reaction;
    if (url.endsWith("/collaborators/maintainer/permission")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ permission: "write", role_name: "write" }),
        ),
      );
    }
    if (url === `${API}/pulls/65`) {
      return Promise.resolve(
        new Response(JSON.stringify({
          head: { sha: SHA, repo: { full_name: "zuke-build/zuke" } },
        })),
      );
    }
    if (url.includes("/actions/workflows/ai-review.yml/runs?")) {
      return Promise.resolve(
        new Response(JSON.stringify({ workflow_runs: runs })),
      );
    }
    if (url.endsWith("/rerun")) {
      reruns.push(url);
      return Promise.resolve(new Response(null, { status: 201 }));
    }
    return Promise.reject(new Error(`unexpected call ${url}`));
  }) as typeof globalThis.fetch;
  return { reactions, reruns, fetch };
}

/** A build whose `review` target is gated by a reviewer using `fetch`. */
function build(fetch: typeof globalThis.fetch, log: string[]) {
  return class Reviewed extends Build {
    review = target()
      .validateBefore(
        securityReviewer((r) =>
          r.provider("claude").apiKey("k").comment()
            .diff((d) => d.text("diff")).fetch(fetch)
        ),
      )
      .executes(() => {
        log.push("review");
        return Promise.resolve();
      });
  };
}

/** Run `review --preflight` as the command job's step would, reading its outputs. */
async function preflight(runs: unknown[]) {
  const fake = github(runs);
  const log: string[] = [];
  let code = -1;
  let outputs = "";
  await withTemp(async (dir) => {
    const output = `${dir}/output`;
    await withEnv({
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: "zuke-build/zuke",
      GITHUB_REF: "refs/heads/master",
      GITHUB_WORKFLOW_REF:
        "zuke-build/zuke/.github/workflows/ai-review.yml@refs/heads/master",
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: undefined,
      GITHUB_TOKEN: "job-token",
      ZUKE_REVIEW_PR: "65",
      ZUKE_REVIEW_COMMENT: "6501",
      ZUKE_REVIEW_ACTOR: "maintainer",
      ZUKE_REVIEW_RERUN: "true",
    }, async () => {
      code = (await runCli(build(fake.fetch, log), ["review", "--preflight"]))
        .code;
    });
    if (await FileTasks.exists(output)) {
      outputs = await FileTasks.readText(output);
    }
  });
  return { code, outputs, log, ...fake };
}

test("--preflight re-runs the pull request's own review and sets the output", async () => {
  const run = await preflight([{
    id: 11,
    head_sha: SHA,
    head_repository: { full_name: "zuke-build/zuke" },
    pull_requests: [{ number: 65 }],
  }]);
  assertEquals(run.code, 0);
  assertEquals(run.reruns, [`${API}/actions/runs/11/rerun`]);
  assertEquals(run.outputs, "rerun=true\n");
  assertEquals(run.log, []);
  assertEquals(
    run.reactions.on(
      "https://api.github.com/repos/zuke-build/zuke/issues/comments/6501/reactions",
    ),
    ["+1"],
  );
});

test("--preflight with no run to re-run leaves the review to the job", async () => {
  const run = await preflight([]);
  assertEquals(run.code, 0);
  assertEquals(run.reruns, []);
  assertEquals(run.outputs, "");
  assertEquals(
    run.reactions.on(
      "https://api.github.com/repos/zuke-build/zuke/issues/comments/6501/reactions",
    ),
    [],
  );
});
