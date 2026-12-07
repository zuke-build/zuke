// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import {
  githubPullReviews,
  pullReviewMarker,
} from "../src/hosts/github_pull_reviews.ts";
import { githubHost } from "../src/hosts/github.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const PULL = "https://api.github.com/repos/o/r/pulls/7";
const CONTEXT = { token: "t", owner: "o", repo: "r", pull: 7 };

/** One review as GitHub lists it. */
interface FakeReview {
  id: number;
  state: string;
  commit_id: string;
  body: string;
  user: { login: string; type: string };
}

/** A review by the bot, marked as `event`. */
function own(
  id: number,
  event: "APPROVE" | "REQUEST_CHANGES",
  state: string,
  commit: string,
): FakeReview {
  return {
    id,
    state,
    commit_id: commit,
    body: `${pullReviewMarker(event)}\nbody`,
    user: { login: "zuke-build[bot]", type: "Bot" },
  };
}

/**
 * A fake GitHub holding the pull request's head and reviews, logging every
 * write as `METHOD path body`.
 */
function github(
  options: {
    head?: string;
    reviews?: unknown[];
    self?: string;
    refuse?: boolean;
  } = {},
) {
  const writes: string[] = [];
  const impl = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      writes.push(`${method} ${url.slice(PULL.length)} ${init?.body ?? ""}`);
      return Promise.resolve(
        new Response("{}", { status: options.refuse ? 422 : 200 }),
      );
    }
    if (url === PULL) {
      return Promise.resolve(
        new Response(JSON.stringify({ head: { sha: options.head ?? A } })),
      );
    }
    if (url.startsWith(`${PULL}/reviews`)) {
      return Promise.resolve(
        new Response(JSON.stringify(options.reviews ?? [])),
      );
    }
    if (url === "https://api.github.com/user" && options.self !== undefined) {
      return Promise.resolve(
        new Response(JSON.stringify({ login: options.self })),
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  }) as typeof fetch;
  return { fetch: impl, writes };
}

test("approve submits an APPROVE review pinned to the reviewed commit, marked", async () => {
  const gh = github();
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.approve(A, "clean", gh.fetch), "posted");
  assertEquals(gh.writes.length, 1);
  const [method, path, ...body] = gh.writes[0].split(" ");
  assertEquals([method, path], ["POST", "/reviews"]);
  const sent = JSON.parse(body.join(" "));
  assertEquals(sent.event, "APPROVE");
  assertEquals(sent.commit_id, A);
  assertEquals(sent.body, `${pullReviewMarker("APPROVE")}\nclean`);
});

test("approve refuses a commit that is no longer the head", async () => {
  const gh = github({ head: B });
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.approve(A, "clean", gh.fetch), "moved");
  assertEquals(gh.writes, []);
});

test("an unreadable head is never approved", async () => {
  const failing =
    (() =>
      Promise.resolve(new Response("{}", { status: 500 }))) as typeof fetch;
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.head(failing), undefined);
  assertEquals(await reviews.approve(A, "clean", failing), "refused");
});

test("approve does not repeat an approval already standing on the commit", async () => {
  const gh = github({ reviews: [own(1, "APPROVE", "APPROVED", A)] });
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.approve(A, "clean", gh.fetch), "posted");
  assertEquals(gh.writes, []);
});

test("approve replaces a standing request for changes", async () => {
  const gh = github({
    reviews: [own(1, "REQUEST_CHANGES", "CHANGES_REQUESTED", A)],
  });
  assertEquals(
    await githubPullReviews(CONTEXT).approve(A, "clean", gh.fetch),
    "posted",
  );
  assertStringIncludes(gh.writes[0], '"event":"APPROVE"');
});

test("a host refusal is refused, never thrown", async () => {
  const gh = github({ refuse: true });
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.approve(A, "clean", gh.fetch), "refused");
  assertEquals(await reviews.requestChanges(A, "found", gh.fetch), "refused");
  const broken =
    ((input: string | URL | Request) =>
      String(input) === PULL
        ? Promise.resolve(new Response(JSON.stringify({ head: { sha: A } })))
        : Promise.resolve(new Response("{}", { status: 500 }))) as typeof fetch;
  assertEquals(await reviews.approve(A, "clean", broken), "refused");
  assertEquals(await reviews.withdraw("why", broken), 0);
});

test("requestChanges submits once, then leaves its standing request alone", async () => {
  const fresh = github({ reviews: [own(1, "APPROVE", "APPROVED", A)] });
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.requestChanges(B, "found", fresh.fetch), "moved");
  assertEquals(await reviews.requestChanges(A, "found", fresh.fetch), "posted");
  assertStringIncludes(fresh.writes[0], '"event":"REQUEST_CHANGES"');
  const standing = github({
    head: B,
    reviews: [own(1, "REQUEST_CHANGES", "CHANGES_REQUESTED", A)],
  });
  assertEquals(
    await reviews.requestChanges(B, "found", standing.fetch),
    "posted",
  );
  assertEquals(standing.writes, []);
});

test("a request a maintainer dismissed stays dismissed on that commit, not the next", async () => {
  const reviewsOn = [own(1, "REQUEST_CHANGES", "DISMISSED", A)];
  const same = github({ reviews: reviewsOn });
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.requestChanges(A, "found", same.fetch), "posted");
  assertEquals(same.writes, []);
  const next = github({ head: B, reviews: reviewsOn });
  assertEquals(await reviews.requestChanges(B, "found", next.fetch), "posted");
  assertEquals(next.writes.length, 1);
});

test("a dismissed approval does not stop a request for changes on its commit", async () => {
  const gh = github({ reviews: [own(1, "APPROVE", "DISMISSED", A)] });
  assertEquals(
    await githubPullReviews(CONTEXT).requestChanges(A, "found", gh.fetch),
    "posted",
  );
  assertEquals(gh.writes.length, 1);
});

test("withdraw dismisses the token's own marked approvals only, keeping the head's", async () => {
  const gh = github({
    reviews: [
      own(1, "APPROVE", "APPROVED", A),
      own(2, "APPROVE", "APPROVED", B),
      own(3, "REQUEST_CHANGES", "CHANGES_REQUESTED", A),
      // A maintainer's approval, and one quoting the marker mid-body.
      {
        id: 4,
        state: "APPROVED",
        commit_id: A,
        body: "lgtm",
        user: { login: "maintainer", type: "User" },
      },
      {
        id: 5,
        state: "APPROVED",
        commit_id: A,
        body: `see ${pullReviewMarker("APPROVE")}\n`,
        user: { login: "other[bot]", type: "Bot" },
      },
      // Not even a review.
      { id: 6, state: "APPROVED" },
    ],
  });
  const reviews = githubPullReviews(CONTEXT);
  assertEquals(await reviews.withdraw("stale", gh.fetch, B), 1);
  assertEquals(gh.writes, [
    'PUT /reviews/1/dismissals {"message":"stale","event":"DISMISS"}',
  ]);
});

test("a marked approval by a person counts as ours only when the token is that person", async () => {
  const mine: FakeReview = {
    ...own(1, "APPROVE", "APPROVED", A),
    user: { login: "me", type: "User" },
  };
  const stranger = github({ reviews: [mine] });
  assertEquals(
    await githubPullReviews(CONTEXT).withdraw("x", stranger.fetch),
    0,
  );
  const self = github({ reviews: [mine], self: "me" });
  assertEquals(await githubPullReviews(CONTEXT).withdraw("x", self.fetch), 1);
});

test("a dismissal GitHub refuses is not counted", async () => {
  const gh = github({
    reviews: [own(1, "APPROVE", "APPROVED", A)],
    refuse: true,
  });
  assertEquals(await githubPullReviews(CONTEXT).withdraw("x", gh.fetch), 0);
});

test("the GitHub host offers pull reviews only with a pull-request context", () => {
  const env = (vars: Record<string, string>) => (name: string) => vars[name];
  assertEquals(
    githubHost.pullReviews?.("t", env({ GITHUB_REPOSITORY: "o/r" })),
    undefined,
  );
  const reviews = githubHost.pullReviews?.(
    "t",
    env({ GITHUB_REPOSITORY: "o/r", GITHUB_REF: "refs/pull/7/merge" }),
  );
  assertEquals(reviews?.key, "github\no/r\n7");
});
