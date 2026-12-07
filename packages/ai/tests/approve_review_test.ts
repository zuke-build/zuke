// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * A lone reviewer's `.approve()`, driven through `validate(...)`: the commit
 * it pins, the decisions it makes alone, and the hosts and failures it shrugs
 * off. Each test uses its own pull request number, since stale approvals are
 * cleared once per run and pull request in a process.
 */

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import { type Reviewer, securityReviewer } from "../mod.ts";
import type { Configure } from "@zuke/core/tooling";
import { withEnv } from "../../../tests/_env.ts";
import { captureLines } from "../../../tests/_console.ts";
import { noRedactionContext } from "../../../tests/support/ai/_context.ts";

const HEAD = "e".repeat(40);

const DIFF = "diff --git a/src/app.ts b/src/app.ts\n" +
  "--- a/src/app.ts\n+++ b/src/app.ts\n@@\n+const x = eval(input);\n";

const CLEAN = JSON.stringify({
  content: [{
    type: "text",
    text: JSON.stringify({ score: 0, severity: "none", findings: [] }),
  }],
  stop_reason: "end_turn",
});

/**
 * Review pull request `pull` with `configure` on a fake GitHub whose head is
 * {@link HEAD}, from a checkout `git` describes. Resolves to the review
 * events GitHub was sent and the console lines.
 */
async function review(
  pull: number,
  git: (argv: string[]) => Promise<string>,
  configure: Configure<Reviewer> = (r) => r,
  options: { env?: Record<string, string | undefined>; github?: number } = {},
): Promise<{ events: string[]; lines: string[] }> {
  const events: string[] = [];
  const impl = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.startsWith("https://api.github.com/")) {
      if (options.github !== undefined) {
        return Promise.resolve(new Response("{}", { status: options.github }));
      }
      if (url.endsWith(`/pulls/${pull}`)) {
        return Promise.resolve(
          new Response(JSON.stringify({ head: { sha: HEAD } })),
        );
      }
      if (method === "POST" && url.endsWith(`/pulls/${pull}/reviews`)) {
        events.push(JSON.parse(String(init?.body)).event);
      }
      return Promise.resolve(
        new Response(method === "GET" ? "[]" : JSON.stringify({ id: 1 })),
      );
    }
    return Promise.resolve(new Response(CLEAN));
  }) as typeof fetch;
  const lines = await captureLines(() =>
    withEnv({
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: "zuke-build/zuke",
      GITHUB_REF: `refs/pull/${pull}/merge`,
      GITHUB_TOKEN: "tkn",
      GITHUB_STEP_SUMMARY: undefined,
      ZUKE_REVIEW_PR: undefined,
      ...options.env,
    }, async () => {
      await securityReviewer((r) =>
        configure(
          r.provider("claude").apiKey("k").comment().reactions(false)
            .exec(git).fetch(impl).approve(),
        )
      ).validate(noRedactionContext("deploy"));
    })
  );
  return { events, lines };
}

/** A checkout of the pull request's merge commit, whose second parent is {@link HEAD}. */
function merged(argv: string[]): Promise<string> {
  if (argv[1] === "rev-parse") {
    return argv.at(-1) === "HEAD^2^{commit}"
      ? Promise.resolve(HEAD)
      : Promise.reject(new Error("unknown revision"));
  }
  return Promise.resolve(DIFF);
}

test("a lone clean reviewer approves the head behind the merge commit", async () => {
  const { events } = await review(9101, merged);
  assertEquals(events, ["APPROVE"]);
});

test("a checkout that is not a merge is its own head", async () => {
  const { events } = await review(
    9102,
    (argv) =>
      argv[1] === "rev-parse"
        ? argv.at(-1) === "HEAD^{commit}"
          ? Promise.resolve(HEAD)
          : Promise.reject(new Error("no second parent"))
        : Promise.resolve(DIFF),
  );
  assertEquals(events, ["APPROVE"]);
});

test("a head git cannot read, or answers oddly, is never approved", async () => {
  const unreadable = await review(
    9103,
    (argv) =>
      argv[1] === "rev-parse"
        ? Promise.reject(new Error("not a git repository"))
        : Promise.resolve(DIFF),
  );
  assertEquals(unreadable.events, []);
  const odd = await review(
    9104,
    (argv) => Promise.resolve(argv[1] === "rev-parse" ? "HEAD" : DIFF),
  );
  assertEquals(odd.events, []);
});

test("a diff truncated by maxDiffTokens is never approved", async () => {
  const { events } = await review(9105, merged, (r) => r.maxDiffTokens(1));
  assertEquals(events, []);
});

test("an empty diff reviewed nothing, so it approves nothing", async () => {
  const { events } = await review(
    9106,
    (argv) => argv[1] === "rev-parse" ? merged(argv) : Promise.resolve(""),
  );
  assertEquals(events, []);
});

test("a GitHub that refuses everything warns, and never fails the review", async () => {
  const { events, lines } = await review(9107, merged, (r) => r, {
    github: 500,
  });
  assertEquals(events, []);
  assertStringIncludes(lines.join("\n"), "could not approve");
});

test("a host without approvals warns that .approve() does nothing there", async () => {
  const { lines } = await review(9108, merged, (r) => r, {
    env: {
      GITHUB_ACTIONS: undefined,
      GITLAB_CI: "true",
      CI_PROJECT_ID: "1",
      CI_MERGE_REQUEST_IID: "9108",
      CI_JOB_TOKEN: undefined,
      GITLAB_TOKEN: undefined,
    },
  });
  assertStringIncludes(
    lines.join("\n"),
    ".approve() is not supported on GitLab",
  );
});

test("a comment token that cannot be minted warns, and never fails the review", async () => {
  const { events, lines } = await review(
    9109,
    merged,
    (r) => r.commentToken(() => Promise.reject(new Error("mint refused"))),
  );
  assertEquals(events, []);
  const said = lines.join("\n");
  assertStringIncludes(
    said,
    "could not withdraw stale approvals: mint refused",
  );
  assertStringIncludes(
    said,
    "could not submit its review decision: mint refused",
  );
});
