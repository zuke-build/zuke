// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * A lone reviewer's `.approve()`, driven through `validate(...)`: the commit
 * it pins, the decisions it makes alone, and the hosts and failures it shrugs
 * off.
 */

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import { type Reviewer, securityReviewer } from "../mod.ts";
import type { Configure } from "@zuke/core/tooling";
import { withEnv } from "../../../tests/_env.ts";
import { captureLines } from "../../../tests/_console.ts";
import { noRedactionContext } from "../../../tests/support/ai/_context.ts";
import { pullReviewMarker } from "../src/hosts/github_pull_reviews.ts";

const HEAD = "e".repeat(40);
const MERGE = "f".repeat(40);
const BASE = "0".repeat(40);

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
 * {@link HEAD}, on a base branch whose ruleset dismisses stale approvals
 * unless `stale` is `false`, from a checkout `git` describes. Resolves to the
 * review events GitHub was sent and the console lines.
 */
async function review(
  pull: number,
  git: (argv: string[]) => Promise<string>,
  configure: Configure<Reviewer> = (r) => r,
  options: {
    env?: Record<string, string | undefined>;
    github?: number;
    /** The run id the review runs under; none by default. */
    run?: string;
    /** Reviews already on the pull request, as GitHub lists them. */
    reviews?: unknown[];
    /** Whether the base branch's rules dismiss stale approvals; yes by default. */
    stale?: boolean;
    /** Each login's repository role; any other login's lookup is a 404. */
    roles?: Record<string, string>;
    /** Who pushed the branch, newest first, the newest being {@link HEAD}'s. */
    pushers?: (string | null)[];
    /** The commit the newest push left; {@link HEAD} by default. */
    pushed?: string;
  } = {},
): Promise<
  {
    events: string[];
    lines: string[];
    dismissed: string[];
    asked: string[];
    refs: string[];
  }
> {
  const events: string[] = [];
  const asked: string[] = [];
  const refs: string[] = [];
  const dismissed: string[] = [];
  const impl: typeof fetch = (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.startsWith("https://api.github.com/")) {
      if (options.github !== undefined) {
        return Promise.resolve(new Response("{}", { status: options.github }));
      }
      if (url.endsWith(`/pulls/${pull}`)) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ head: { sha: HEAD }, base: { ref: "main" } }),
          ),
        );
      }
      if (url.includes("/activity?")) {
        refs.push(new URL(url).searchParams.get("ref") ?? "");
        if (options.pushers === undefined) {
          return Promise.resolve(new Response("{}", { status: 403 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify(options.pushers.map((login, i) => ({
            after: i === 0 ? options.pushed ?? HEAD : BASE,
            actor: login === null ? null : { login },
          })))),
        );
      }
      const login = /\/collaborators\/([^/]+)\/permission/.exec(url)?.[1];
      if (login !== undefined) {
        asked.push(login);
        const role = options.roles?.[login];
        return Promise.resolve(
          role === undefined
            ? new Response("{}", { status: 404 })
            : new Response(
              JSON.stringify({ permission: role, role_name: role }),
            ),
        );
      }
      if (url.includes("/rules/branches/main")) {
        return Promise.resolve(
          new Response(JSON.stringify([{
            type: "pull_request",
            parameters: {
              dismiss_stale_reviews_on_push: options.stale ?? true,
            },
          }])),
        );
      }
      if (url.endsWith("/graphql")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ data: { viewer: { login: "zuke-build" } } }),
          ),
        );
      }
      if (method === "POST" && url.endsWith(`/pulls/${pull}/reviews`)) {
        events.push(JSON.parse(String(init?.body)).event);
      }
      if (method === "PUT" && url.endsWith("/dismissals")) dismissed.push(url);
      if (method === "GET" && url.includes(`/pulls/${pull}/reviews`)) {
        return Promise.resolve(
          new Response(JSON.stringify(options.reviews ?? [])),
        );
      }
      return Promise.resolve(
        new Response(method === "GET" ? "[]" : JSON.stringify({ id: 1 })),
      );
    }
    return Promise.resolve(new Response(CLEAN));
  };
  const lines = await captureLines(() =>
    withEnv({
      GITHUB_ACTIONS: "true",
      GITHUB_REPOSITORY: "zuke-build/zuke",
      GITHUB_REF: `refs/pull/${pull}/merge`,
      GITHUB_TOKEN: "tkn",
      GITHUB_STEP_SUMMARY: undefined,
      ZUKE_REVIEW_PR: undefined,
      GITHUB_SHA: MERGE,
      ...options.env,
    }, async () => {
      await securityReviewer((r) =>
        configure(
          r.provider("claude").apiKey("k").comment().reactions(false)
            .exec(git).fetch(impl).approve(),
        )
      ).validate({ ...noRedactionContext("deploy"), runId: options.run });
    })
  );
  return { events, lines, dismissed, asked, refs };
}

/**
 * A depth-1 checkout of the pull request's merge commit, as `actions/checkout`
 * makes one: `HEAD^2` does not resolve, since the history is cut, but the
 * commit object still names both parents — the base, then {@link HEAD}.
 * `parents` replaces what it names; `diff` replaces the diff.
 */
function shallow(
  options: { parents?: string[]; diff?: string } = {},
): (argv: string[]) => Promise<string> {
  return (argv) => {
    if (argv[1] === "rev-parse") {
      return argv.at(-1) === "HEAD^{commit}"
        ? Promise.resolve(`${MERGE}\n`)
        : Promise.reject(new Error("unknown revision"));
    }
    if (argv[1] === "cat-file") {
      return argv.at(-1) === MERGE
        ? Promise.resolve(
          [
            "tree 1234",
            ...(options.parents ?? [BASE, HEAD]).map((p) => `parent ${p}`),
            "",
            "Merge",
          ].join("\n"),
        )
        : Promise.reject(new Error("bad object"));
    }
    return Promise.resolve(options.diff ?? DIFF);
  };
}

const merged = shallow();

test("a lone clean reviewer approves the head behind the merge commit, from a shallow clone", async () => {
  const { events } = await review(9101, merged);
  assertEquals(events, ["APPROVE"]);
});

test("a commit that is not a two-parent merge cannot be pinned, so nothing is approved", async () => {
  assertEquals((await review(9102, shallow({ parents: [BASE] }))).events, []);
  assertEquals(
    (await review(9110, shallow({ parents: [BASE, "nope"] }))).events,
    [],
  );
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

test("a checkout that is not the commit the event names cannot be pinned", async () => {
  // The workflow checked out the head itself, a merge whose second parent its
  // author chose — not GitHub's merge commit.
  const { events } = await review(9112, merged, (r) => r, {
    env: { GITHUB_SHA: "9".repeat(40) },
  });
  assertEquals(events, []);
});

test("a diff truncated by maxDiffTokens is never approved", async () => {
  const { events } = await review(9105, merged, (r) => r.maxDiffTokens(1));
  assertEquals(events, []);
});

test("a changed file the globs left out was not reviewed, so nothing is approved", async () => {
  const lock = "diff --git a/deno.lock b/deno.lock\n" +
    "--- a/deno.lock\n+++ b/deno.lock\n@@\n+changed\n";
  const { events } = await review(9111, shallow({ diff: DIFF + lock }));
  assertEquals(events, []);
});

test("a changed file whose name git quotes was not reviewed, so nothing is approved", async () => {
  const quoted = 'diff --git "a/\\303\\261.ts" "b/\\303\\261.ts"\n' +
    '--- "a/\\303\\261.ts"\n+++ "b/\\303\\261.ts"\n@@\n+hidden();\n';
  const { events } = await review(9113, shallow({ diff: DIFF + quoted }));
  assertEquals(events, []);
});

test("an empty diff reviewed nothing, so the pull request is left alone", async () => {
  const { events } = await review(9106, shallow({ diff: "" }));
  assertEquals(events, []);
});

test("a GitHub that refuses everything approves nothing, and never fails the review", async () => {
  const { events, lines } = await review(9107, merged, (r) => r, {
    github: 500,
  });
  assertEquals(events, []);
  // An unreadable head decides nothing, quietly: the review itself finished.
  assertStringIncludes(lines.join("\n"), "score 0/10");
});

test("a host without approvals warns once that .approve() does nothing there", async () => {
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
  const warned = lines.filter((line) =>
    line.includes(".approve() is not supported on GitLab")
  );
  assertEquals(warned.length, 1);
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

test("stale approvals are cleared by every run, with nothing remembered between them", async () => {
  // An approval of an older commit, by the App — what a push leaves behind.
  const stale = {
    id: 7,
    state: "APPROVED",
    commit_id: "1".repeat(40),
    body: `${pullReviewMarker("APPROVE")}\nold`,
    user: { login: "zuke-build[bot]", type: "Bot" },
  };
  const options = { run: "same-run", reviews: [stale] };
  // Two validations in one process, same run id and pull request: neither is
  // skipped on the strength of a memo the other left behind.
  const first = await review(9114, merged, (r) => r, options);
  const second = await review(9114, merged, (r) => r, options);
  assertEquals(first.dismissed.length, 1);
  assertEquals(second.dismissed.length, 1);
});

test("a base branch whose rules keep stale approvals is never approved, and says why", async () => {
  const { events, lines } = await review(9115, merged, (r) => r, {
    stale: false,
  });
  assertEquals(events, []);
  assertStringIncludes(
    lines.join("\n"),
    "Dismiss stale pull request approvals",
  );
});

/** What a trusted push review's job hands the build about the pull request. */
function opened(
  author: string,
  floor: Record<string, string> = {},
): Record<string, string> {
  return {
    ZUKE_REVIEW_AUTHOR: author,
    ZUKE_REVIEW_BRANCH: "fix/a&b",
    ...floor,
  };
}

const MAINTAIN = { ZUKE_REVIEW_ROLE: "maintain" };

test("a push review approves when the command would admit its author and everyone who pushed", async () => {
  const roles = { ann: "maintain", ben: "admin" };
  const both = await review(9120, merged, (r) => r, {
    env: opened("ann", MAINTAIN),
    pushers: ["ben", "ann", "ben"],
    roles,
  });
  assertEquals(both.events, ["APPROVE"]);
  // Each person is asked about once, for the branch the job names.
  assertEquals(both.asked, ["ann", "ben"]);
  assertEquals(both.refs, ["refs/heads/fix/a&b"]);
  // A named login is not asked about at all.
  const named = await review(9121, merged, (r) => r, {
    env: opened("cat", { ...MAINTAIN, ZUKE_REVIEW_USERS: "cat" }),
    pushers: ["cat"],
  });
  assertEquals(named.events, ["APPROVE"]);
  assertEquals(named.asked, []);
  // Without a command's floor the default is push access.
  const floorless = await review(9122, merged, (r) => r, {
    env: opened("dev"),
    pushers: ["dev"],
    roles: { dev: "write" },
  });
  assertEquals(floorless.events, ["APPROVE"]);
});

test("a push review holds its approval when the author or any pusher is below the floor, and says who", async () => {
  const roles = { ann: "maintain", dev: "write" };
  for (
    const [pull, author, pushers] of [
      [9123, "dev", ["ann"]],
      [9124, "ann", ["dev"]],
      // An admitted person's later push does not clear an earlier one.
      [9125, "ann", ["ann", "dev"]],
    ] as const
  ) {
    const { events, lines } = await review(pull, merged, (r) => r, {
      env: opened(author, MAINTAIN),
      pushers: [...pushers],
      roles,
    });
    assertEquals(events, []);
    assertStringIncludes(
      lines.join("\n"),
      "did not approve: dev has the write role; an approval on push needs " +
        "maintain or above",
    );
  }
});

test("a push review never approves for a bot, a missing login, or an answer it cannot read", async () => {
  const roles = { ann: "admin" };
  const cases: [number, string, Parameters<typeof review>[3], string][] = [
    [
      9126,
      "dependabot[bot]",
      { pushers: ["dependabot[bot]"] },
      "the pull request author's login is not a GitHub login",
    ],
    [
      9127,
      "ann",
      { pushers: ["autofix[bot]", "ann"] },
      "the pusher's login is not a GitHub login",
    ],
    [9128, "ann", { pushers: [null] }, "the pusher's login is not a GitHub"],
    [9129, "", { pushers: ["ann"] }, "author's login is not a GitHub login"],
    [9130, "ghost", { pushers: ["ghost"] }, "could not read ghost's role"],
    [9131, "ann", {}, "could not read who pushed the branch"],
    [
      9132,
      "ann",
      { pushers: ["ann"], pushed: "a".repeat(40) },
      "the head's push is not in the activity log",
    ],
  ];
  for (const [pull, author, options, why] of cases) {
    const { events, lines } = await review(pull, merged, (r) => r, {
      env: opened(author),
      roles,
      ...options,
    });
    assertEquals(events, []);
    assertStringIncludes(lines.join("\n"), why);
  }
});
