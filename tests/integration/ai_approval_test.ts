// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Integration: two AI reviewers set to `.approve()` gating one real build
 * through the CLI `main()`, on a fake GitHub — proving that the panel approves
 * the reviewed commit only when every member is clean, requests changes while
 * any finding is open (and that the next clean run turns it into an approval),
 * withdraws an approval left on an older commit, never decides on a diff it
 * cannot pin to a commit, and refuses `.approve()` without `.comment()`.
 */

import { test } from "../_testing.ts";
import { assertEquals, assertStringIncludes } from "../_assert.ts";
import { Build, target } from "../../packages/core/mod.ts";
import {
  genericReviewer,
  type Reviewer,
  securityReviewer,
} from "../../packages/ai/mod.ts";
import { runCli } from "./_harness.ts";
import { withEnv } from "../_env.ts";

const HEAD = "c".repeat(40);
const OLD = "d".repeat(40);
const PULL = "https://api.github.com/repos/zuke-build/zuke/pulls/801";

const DIFF = "diff --git a/src/app.ts b/src/app.ts\n" +
  "--- a/src/app.ts\n+++ b/src/app.ts\n@@\n+const x = eval(input);\n";

const CLEAN = claude({ score: 0, severity: "none", findings: [] });
const FINDING = claude({
  score: 3,
  severity: "low",
  findings: [{ title: "Nit", severity: "low", file: "src/app.ts" }],
});

/** A Claude Messages-API response carrying `assessment`. */
function claude(assessment: unknown): string {
  return JSON.stringify({
    content: [{ type: "text", text: JSON.stringify(assessment) }],
    stop_reason: "end_turn",
  });
}

/** One review on the fake pull request. */
interface Review {
  id: number;
  state: string;
  commit_id: string;
  body: string;
  user: { login: string; type: string };
}

/**
 * A fake GitHub: the pull request's head and its reviews, which POSTs add (as
 * the bot) and PUTs dismiss. Any other GitHub call answers an empty listing or
 * an id; provider calls are answered from `responses` in order.
 */
function fakeGithub(responses: string[], reviews: Review[] = []) {
  let served = 0;
  const impl: typeof fetch = (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === PULL) {
      return Promise.resolve(
        new Response(JSON.stringify({ head: { sha: HEAD } })),
      );
    }
    if (url.startsWith(`${PULL}/reviews`)) {
      const dismissal = url.match(/\/reviews\/(\d+)\/dismissals$/);
      if (method === "PUT" && dismissal !== null) {
        const review = reviews.find((r) => r.id === Number(dismissal[1]));
        if (review !== undefined) review.state = "DISMISSED";
      } else if (method === "POST") {
        const sent = JSON.parse(String(init?.body));
        reviews.push({
          id: reviews.length + 100,
          state: sent.event === "APPROVE" ? "APPROVED" : "CHANGES_REQUESTED",
          commit_id: sent.commit_id,
          body: sent.body,
          user: { login: "zuke-build[bot]", type: "Bot" },
        });
      }
      return Promise.resolve(new Response(JSON.stringify(reviews)));
    }
    if (url.startsWith("https://api.github.com/")) {
      return Promise.resolve(
        new Response(method === "GET" ? "[]" : JSON.stringify({ id: 0 })),
      );
    }
    const next = responses[Math.min(served++, responses.length - 1)];
    return Promise.resolve(new Response(next));
  };
  return { fetch: impl, reviews };
}

const MERGE = "e".repeat(40);

/**
 * A git that fetches the pull request's merge ref two commits deep: the merge
 * commit's object names the base and then {@link HEAD} as its parents.
 */
function git(argv: string[]): Promise<string> {
  if (argv[1] === "diff") return Promise.resolve(DIFF);
  if (argv[1] === "rev-parse") {
    return argv.at(-1) === "refs/zuke/pull/801/merge^{commit}"
      ? Promise.resolve(`${MERGE}\n`)
      : Promise.reject(new Error("no such ref"));
  }
  if (argv[1] === "cat-file") {
    return Promise.resolve(
      `tree 1\nparent ${"0".repeat(40)}\nparent ${HEAD}\n\nMerge\n`,
    );
  }
  return Promise.resolve("");
}

/** Run a build of two reviewers, configured by `setup`, against `github`. */
async function review(
  github: ReturnType<typeof fakeGithub>,
  setup: (r: Reviewer) => Reviewer = (r) =>
    r.comment().approve((a) => a.requestChanges()),
  second: (r: Reviewer) => Reviewer = setup,
): Promise<{ code: number; output: string }> {
  class Pipeline extends Build {
    security = securityReviewer((r) =>
      setup(
        r.provider("claude").apiKey("k").reactions(false).exec(git)
          .fetch(github.fetch),
      )
    );
    general = genericReviewer((r) =>
      second(
        r.provider("claude").apiKey("k").reactions(false).exec(git)
          .fetch(github.fetch),
      )
    );
    deploy = target()
      .validateBefore(this.security, this.general)
      .executes(() => Promise.resolve());
  }
  let result = { code: -1, output: "" };
  await withEnv(
    {
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: "zuke-build/zuke",
      GITHUB_REF: "refs/heads/master",
      GITHUB_TOKEN: "tkn",
      GITHUB_STEP_SUMMARY: undefined,
      ZUKE_REVIEW_PR: "801",
      ZUKE_REVIEW_COMMENT: undefined,
    },
    async () => {
      const run = await runCli(Pipeline, ["deploy"]);
      result = { code: run.code, output: `${run.out}\n${run.err}` };
    },
  );
  return result;
}

/** The decisions on the pull request, as `state@commit`. */
function states(reviews: Review[]): string[] {
  return reviews.map((r) => `${r.state}@${r.commit_id.slice(0, 1)}`);
}

test("a clean panel approves the reviewed commit once, withdrawing an older approval", async () => {
  const github = fakeGithub(
    [CLEAN, CLEAN],
    [{
      id: 1,
      state: "APPROVED",
      commit_id: OLD,
      body: "<!-- zuke-ai-decision:APPROVE -->\nold",
      user: { login: "zuke-build[bot]", type: "Bot" },
    }],
  );
  assertEquals((await review(github)).code, 0);
  assertEquals(states(github.reviews), ["DISMISSED@d", "APPROVED@c"]);
  assertStringIncludes(
    github.reviews[1].body,
    "security review, generic review",
  );
  // A second clean run leaves the standing approval alone.
  assertEquals((await review(github)).code, 0);
  assertEquals(github.reviews.length, 2);
});

test("a finding requests changes, and the next clean run turns it into an approval", async () => {
  const github = fakeGithub([FINDING, CLEAN]);
  assertEquals((await review(github)).code, 0);
  assertEquals(states(github.reviews), ["CHANGES_REQUESTED@c"]);
  assertStringIncludes(github.reviews[0].body, "1 open finding on");
  const clean = fakeGithub([CLEAN, CLEAN], github.reviews);
  assertEquals((await review(clean)).code, 0);
  assertEquals(states(clean.reviews), [
    "CHANGES_REQUESTED@c",
    "APPROVED@c",
  ]);
});

test("without requestChanges, a finding only withdraws the approval", async () => {
  const github = fakeGithub([CLEAN, CLEAN]);
  assertEquals((await review(github, (r) => r.comment().approve())).code, 0);
  const found = fakeGithub([FINDING, CLEAN], github.reviews);
  assertEquals((await review(found, (r) => r.comment().approve())).code, 0);
  assertEquals(states(found.reviews), ["DISMISSED@c"]);
});

test("a panel decides for every member when only one of them set .approve()", async () => {
  // The member without `.approve()` has the finding; the panel still asks.
  const github = fakeGithub([CLEAN, FINDING]);
  const { code } = await review(
    github,
    (r) => r.comment().approve((a) => a.requestChanges()),
    (r) => r.comment(),
  );
  assertEquals(code, 0);
  assertEquals(states(github.reviews), ["CHANGES_REQUESTED@c"]);
  const clean = fakeGithub([CLEAN, CLEAN], github.reviews);
  await review(clean, (r) => r.comment(), (r) => r.comment().approve());
  assertEquals(states(clean.reviews), ["CHANGES_REQUESTED@c", "APPROVED@c"]);
});

test("a literal diff cannot be pinned to a commit, so nothing is approved", async () => {
  const github = fakeGithub([CLEAN, CLEAN]);
  const { code } = await review(
    github,
    (r) => r.comment().approve().diff((d) => d.text(DIFF)),
  );
  assertEquals(code, 0);
  assertEquals(github.reviews, []);
});

test(".approve() without .comment() fails the review, naming the fix", async () => {
  const github = fakeGithub([CLEAN, CLEAN]);
  const { code, output } = await review(github, (r) => r.approve());
  assertEquals(code, 1);
  assertStringIncludes(output, "call .comment()");
  assertEquals(github.reviews, []);
});
