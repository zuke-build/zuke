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
 * write as `METHOD path body`. `self` is the login GraphQL's `viewer` answers
 * with — the App's, without its `[bot]` suffix, unless named — and `null`
 * makes the query fail.
 */
function github(
  options: {
    head?: string;
    reviews?: unknown[];
    self?: string | null;
    refuse?: boolean;
    base?: string;
    rules?: unknown[];
  } = {},
) {
  const writes: string[] = [];
  const impl: typeof fetch = (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "https://api.github.com/graphql") {
      const self = options.self === undefined ? "zuke-build" : options.self;
      return Promise.resolve(
        new Response(JSON.stringify(
          self === null
            ? { errors: [{ message: "Resource not accessible" }] }
            : { data: { viewer: { login: self } } },
        )),
      );
    }
    if (method !== "GET") {
      writes.push(`${method} ${url.slice(PULL.length)} ${init?.body ?? ""}`);
      return Promise.resolve(
        new Response("{}", { status: options.refuse ? 422 : 200 }),
      );
    }
    if (url === PULL) {
      return Promise.resolve(
        new Response(JSON.stringify({
          head: { sha: options.head ?? A },
          base: { ref: options.base ?? "main" },
        })),
      );
    }
    const rules = "https://api.github.com/repos/o/r/rules/branches/";
    if (url.startsWith(rules) && options.rules !== undefined) {
      return Promise.resolve(
        url === `${rules}${encodeURIComponent(options.base ?? "main")}` +
            "?per_page=100"
          ? new Response(JSON.stringify(options.rules))
          : new Response("{}", { status: 404 }),
      );
    }
    if (url.startsWith(`${PULL}/reviews`)) {
      return Promise.resolve(
        new Response(JSON.stringify(options.reviews ?? [])),
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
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
  const failing: typeof fetch = () =>
    Promise.resolve(new Response("{}", { status: 500 }));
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
  const broken: typeof fetch = (input: string | URL | Request) =>
    String(input) === PULL
      ? Promise.resolve(new Response(JSON.stringify({ head: { sha: A } })))
      : Promise.resolve(new Response("{}", { status: 500 }));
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
  assertEquals(reviews === undefined, false);
});

/** A marked review by another bot, which a workflow could post. */
function foreign(
  id: number,
  event: "APPROVE" | "REQUEST_CHANGES",
  state: string,
  commit: string,
): FakeReview {
  return {
    ...own(id, event, state, commit),
    user: { login: "github-actions[bot]", type: "Bot" },
  };
}

test("another bot's marked approval is not ours: approve still submits its own", async () => {
  const gh = github({ reviews: [foreign(1, "APPROVE", "APPROVED", A)] });
  assertEquals(
    await githubPullReviews(CONTEXT).approve(A, "clean", gh.fetch),
    "posted",
  );
  assertStringIncludes(gh.writes[0], '"event":"APPROVE"');
});

test("another bot's marked request for changes does not stand in for ours", async () => {
  const gh = github({
    reviews: [
      own(1, "APPROVE", "APPROVED", A),
      foreign(2, "REQUEST_CHANGES", "CHANGES_REQUESTED", A),
    ],
  });
  assertEquals(
    await githubPullReviews(CONTEXT).requestChanges(A, "found", gh.fetch),
    "posted",
  );
  assertStringIncludes(gh.writes[0], '"event":"REQUEST_CHANGES"');
});

test("withdraw leaves another bot's marked approval alone", async () => {
  const gh = github({
    reviews: [
      own(1, "APPROVE", "APPROVED", A),
      foreign(2, "APPROVE", "APPROVED", A),
    ],
  });
  assertEquals(await githubPullReviews(CONTEXT).withdraw("x", gh.fetch), 1);
  assertEquals(gh.writes.length, 1);
  assertStringIncludes(gh.writes[0], "/reviews/1/dismissals");
});

test("a login the token cannot read: no review stands for ours, and withdrawing errs wide", async () => {
  const reviews = [
    own(1, "APPROVE", "APPROVED", A),
    foreign(2, "APPROVE", "APPROVED", B),
  ];
  const approving = github({ reviews, self: null });
  assertEquals(
    await githubPullReviews(CONTEXT).approve(A, "clean", approving.fetch),
    "posted",
  );
  assertEquals(approving.writes.length, 1);
  const withdrawing = github({ reviews, self: null });
  assertEquals(
    await githubPullReviews(CONTEXT).withdraw("x", withdrawing.fetch),
    2,
  );
});

test("the token's own login matches a bot's review with or without its suffix", async () => {
  const gh = github({
    reviews: [own(1, "APPROVE", "APPROVED", A)],
    self: "zuke-build[bot]",
  });
  assertEquals(await githubPullReviews(CONTEXT).withdraw("x", gh.fetch), 1);
});

/** A ruleset's pull-request rule, dismissing stale approvals when `stale`. */
const prRule = (stale: boolean) => ({
  type: "pull_request",
  parameters: { dismiss_stale_reviews_on_push: stale },
});

/** `dismissesStale` on a fresh host, after the head read it depends on. */
async function staleAfterHead(doFetch: typeof fetch): Promise<boolean> {
  const reviews = githubPullReviews(CONTEXT);
  await reviews.head(doFetch);
  return await reviews.dismissesStale(doFetch);
}

test("dismissesStale reads the base branch's pull-request rule", async () => {
  const on = github({
    base: "release/1",
    rules: [{ type: "deletion" }, prRule(true)],
  });
  assertEquals(await staleAfterHead(on.fetch), true);
  for (const rules of [[prRule(false)], [{ type: "deletion" }], []]) {
    assertEquals(await staleAfterHead(github({ rules }).fetch), false);
  }
});

test("dismissesStale takes the base from the head read, reading the pull request once", async () => {
  const on = github({ rules: [prRule(true)] });
  const pulls: string[] = [];
  const counting: typeof fetch = (input, init) => {
    if (String(input) === PULL) pulls.push(String(input));
    return on.fetch(input, init);
  };
  const reviews = githubPullReviews(CONTEXT);
  // Before any head read there is no base to ask about, and nothing is sent.
  assertEquals(await reviews.dismissesStale(counting), false);
  assertEquals(pulls.length, 0);
  assertEquals(await reviews.head(counting), A);
  assertEquals(await reviews.dismissesStale(counting), true);
  assertEquals(pulls.length, 1);
});

test("dismissesStale answers false when the rules or the base cannot be read", async () => {
  // No rules endpoint: classic branch protection, or a token that may not read.
  assertEquals(await staleAfterHead(github().fetch), false);
  const failing: typeof fetch = () =>
    Promise.resolve(new Response("{}", { status: 500 }));
  assertEquals(await staleAfterHead(failing), false);
  const noBase: typeof fetch = () =>
    Promise.resolve(new Response(JSON.stringify({ head: { sha: A } })));
  assertEquals(await staleAfterHead(noBase), false);
  // A head read that fails forgets the base an earlier one read.
  const on = github({ rules: [prRule(true)] });
  const reviews = githubPullReviews(CONTEXT);
  await reviews.head(on.fetch);
  await reviews.head(failing);
  assertEquals(await reviews.dismissesStale(on.fetch), false);
});

test("a viewer lookup whose request throws still withdraws through the bot fallback", async () => {
  // GraphQL refused at the transport while REST still answers: the shared
  // helper turns the throw into a reason, so the lookup reads as unknown.
  const gh = github({
    reviews: [
      own(1, "APPROVE", "APPROVED", A),
      foreign(2, "APPROVE", "APPROVED", A),
    ],
  });
  const refusing: typeof fetch = (input, init) =>
    String(input) === "https://api.github.com/graphql"
      ? Promise.reject(new Error("connection reset"))
      : gh.fetch(input, init);
  assertEquals(await githubPullReviews(CONTEXT).withdraw("x", refusing), 2);
});
