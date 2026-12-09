// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import {
  ApprovalSettings,
  clearStale,
  decide,
  type PullDecision,
  settle,
  type StaleScope,
} from "../src/approval.ts";
import type { PullReviewPost, PullReviews } from "../src/hosts/types.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

/** The head `sha`, merging into `main`. */
const at = (sha: string) => ({ sha, base: "main" });

const noFetch: typeof fetch = () => Promise.reject(new Error("unused"));

/** A fake {@link PullReviews} logging every call, answering as configured. */
function recorder(
  options: {
    head?: string;
    post?: PullReviewPost;
    stale?: boolean;
    unreadable?: boolean;
  } = {},
) {
  const log: string[] = [];
  /** Each withdrawal's message, in order. */
  const messages: string[] = [];
  const reviews: PullReviews = {
    staleApprovalRisk(base) {
      log.push(`risk ${base}`);
      return Promise.resolve(
        options.stale === false ? "keeps stale" : undefined,
      );
    },
    head: () =>
      Promise.resolve(options.unreadable ? undefined : at(options.head ?? A)),
    approve(sha) {
      log.push(`approve ${sha}`);
      return Promise.resolve(options.post ?? "posted");
    },
    requestChanges(sha, body) {
      log.push(`changes ${sha} ${body.includes("2 open findings")}`);
      return Promise.resolve(options.post ?? "posted");
    },
    withdraw(message, _doFetch, keep) {
      messages.push(message);
      log.push(`withdraw keep=${keep ?? "-"}`);
      return Promise.resolve(0);
    },
    lift(message) {
      messages.push(message);
      log.push("lift");
      return Promise.resolve(0);
    },
  };
  return { reviews, log, messages };
}

/** Facts of a whole, clean review of `head`. */
const clean = (head = A) => ({
  head,
  findings: 0,
  accepted: new Set<string>(),
  complete: true,
});

test("decide: every reviewer clean on the current head approves it", () => {
  assertEquals(decide([clean(), clean()], at(A)), {
    kind: "approve",
    head: A,
    base: "main",
  });
});

test("decide: open findings request changes, summed across reviewers, even beside a skip", () => {
  assertEquals(
    decide([
      { head: A, findings: 1, accepted: new Set<string>(), complete: true },
      {},
      { head: A, findings: 1, accepted: new Set<string>(), complete: false },
    ], at(A)),
    { kind: "changes", head: A, findings: 2 },
  );
});

test("decide: a finding a maintainer accepted holds the approval and says so", () => {
  assertEquals(
    decide(
      [clean(), {
        head: A,
        findings: 0,
        accepted: new Set(["f1"]),
        complete: true,
      }],
      at(A),
    ),
    {
      kind: "held",
      reason: "a maintainer accepted 1 finding, so a person approves",
    },
  );
  assertEquals(
    // A panel's members each see the others' accepted findings: one id
    // counts once.
    decide([
      { ...clean(), accepted: new Set(["f1", "f2"]) },
      { ...clean(), accepted: new Set(["f2", "f3"]) },
    ], at(A)),
    {
      kind: "held",
      reason: "a maintainer accepted 3 findings, so a person approves",
    },
  );
});

test("decide: a review whose gate tripped never approves, even with no finding open", () => {
  // The gate judges score and severity, so it can fail a review that lists
  // no finding at all.
  assertEquals(decide([clean(), { ...clean(), tripped: true }], at(A)), {
    kind: "held",
    reason: "the review's gate failed",
  });
  assertEquals(decide([{ ...clean(), tripped: false }], at(A)), {
    kind: "approve",
    head: A,
    base: "main",
  });
});

test("decide: a head that moved past the reviewed commit decides nothing", () => {
  assertEquals(decide([clean(A), clean(B)], at(B)), { kind: "moved", head: B });
  assertEquals(
    decide(
      [{ head: A, findings: 2, accepted: new Set<string>(), complete: true }],
      at(B),
    ),
    { kind: "moved", head: B },
  );
});

test("decide: no reviewer reviewed anything, so the pull request is left alone", () => {
  assertEquals(decide([{}, {}], at(A)), { kind: "idle" });
  assertEquals(decide([], at(A)), { kind: "idle" });
});

test("decide: nothing approves without a whole, clean review of the head", () => {
  const unreviewed: PullDecision = {
    kind: "held",
    reason: "a reviewer did not review the pull request's head",
  };
  // A skipped member, an unpinned diff (with or without findings).
  assertEquals(decide([clean(), {}], at(A)), unreviewed);
  assertEquals(
    decide(
      [{ findings: 0, accepted: new Set<string>(), complete: true }],
      at(A),
    ),
    unreviewed,
  );
  assertEquals(
    decide(
      [{ findings: 3, accepted: new Set<string>(), complete: true }],
      at(A),
    ),
    unreviewed,
  );
  // A truncated diff, or a changed file left out.
  assertEquals(decide([{ ...clean(), complete: false }], at(A)), {
    kind: "held",
    reason: "the review did not see the whole diff",
  });
  // An unreadable head.
  assertEquals(decide([clean()], undefined), { kind: "none" });
});

test("settle: a clean run approves and leaves the rest alone", async () => {
  const { reviews, log } = recorder();
  const problem = await settle(
    { kind: "approve", head: A, base: "main" },
    false,
    ["security review"],
    reviews,
    noFetch,
  );
  assertEquals(problem, undefined);
  assertEquals(log, ["risk main", `approve ${A}`]);
});

test("settle: a push that lands while the approval is posted withdraws it", async () => {
  // The head was A when the host checked, B once the approval was in.
  const { reviews, log, messages } = recorder({ head: B });
  assertEquals(
    await settle(
      { kind: "approve", head: A, base: "main" },
      false,
      ["r"],
      reviews,
      noFetch,
    ),
    "withdrew the approval: the pull request has new commits since the review",
  );
  assertEquals(log, ["risk main", `approve ${A}`, `withdraw keep=${B}`]);
  assertStringIncludes(messages[0], "New commits since");
});

test("settle: an approval whose head cannot be read back is withdrawn", async () => {
  const { reviews, log, messages } = recorder({ unreadable: true });
  assertEquals(
    await settle(
      { kind: "approve", head: A, base: "main" },
      false,
      ["r"],
      reviews,
      noFetch,
    ),
    "withdrew the approval: could not confirm the pull request's head after approving",
  );
  assertEquals(log, ["risk main", `approve ${A}`, "withdraw keep=-"]);
  assertStringIncludes(messages[0], "did not pass clean");
});

test("settle: where stale approvals outlive a push, nothing is approved and ours are withdrawn", async () => {
  const { reviews, log } = recorder({ stale: false });
  const problem = await settle(
    { kind: "approve", head: A, base: "main" },
    false,
    ["r"],
    reviews,
    noFetch,
  );
  // The host's own reason is passed on; nothing in the decision names a host.
  assertEquals(problem, "did not approve: keeps stale");
  // Nothing is open, so a standing request for changes is lifted all the same.
  assertEquals(log, ["risk main", "withdraw keep=-", "lift"]);
});

test("settle: an approval that did not land withdraws the rest, keeping the current head's", async () => {
  const moved = recorder({ post: "moved", head: B });
  assertEquals(
    await settle(
      { kind: "approve", head: A, base: "main" },
      false,
      ["r"],
      moved.reviews,
      noFetch,
    ),
    "did not approve: the pull request has new commits since the review",
  );
  assertEquals(moved.log, ["risk main", `approve ${A}`, `withdraw keep=${B}`]);
  assertStringIncludes(moved.messages[0], "New commits since");
  const refused = recorder({ post: "refused" });
  assertEquals(
    await settle(
      { kind: "approve", head: A, base: "main" },
      false,
      ["r"],
      refused.reviews,
      noFetch,
    ),
    "could not approve the pull request (the host refused)",
  );
  // A refusal means this run's approval does not stand: the review backs none.
  assertStringIncludes(refused.messages[0], "did not pass clean");
  // Nothing is open on the reviewed head, so the request is lifted; a moved
  // head is the newer run's, so nothing was lifted for it.
  assertEquals(refused.log, [
    "risk main",
    `approve ${A}`,
    `withdraw keep=${A}`,
    "lift",
  ]);
  assertStringIncludes(refused.messages[1], "request for changes is lifted");
});

test("settle: a pull request the token opened is not approved, and nothing else is touched", async () => {
  const { reviews, log } = recorder({ post: "author" });
  assertEquals(
    await settle(
      { kind: "approve", head: A, base: "main" },
      true,
      ["security review"],
      reviews,
      noFetch,
    ),
    "did not approve: the pull request was opened by the account the review " +
      "posts as, and the host does not let a pull request's author review it",
  );
  assertEquals(log, ["risk main", `approve ${A}`]);
});

test("settle: findings withdraw the approval, and request changes only when asked", async () => {
  const plain = recorder();
  await settle(
    { kind: "changes", head: A, findings: 2 },
    false,
    ["r"],
    plain.reviews,
    noFetch,
  );
  assertEquals(plain.log, ["withdraw keep=-"]);
  const asked = recorder();
  assertEquals(
    await settle(
      { kind: "changes", head: A, findings: 2 },
      true,
      ["r"],
      asked.reviews,
      noFetch,
    ),
    undefined,
  );
  assertEquals(asked.log, ["withdraw keep=-", `changes ${A} true`]);
});

test("settle: a request for changes that did not land says why", async () => {
  for (
    const [post, said] of [
      [
        "moved",
        "did not request changes: the pull request has new commits since the review",
      ],
      [
        "refused",
        "could not request changes on the pull request (the host refused)",
      ],
      [
        "author",
        "did not request changes: the pull request was opened by the account the review posts as, and the host does not let a pull request's author review it",
      ],
    ] as const
  ) {
    const { reviews } = recorder({ post });
    assertEquals(
      await settle(
        { kind: "changes", head: A, findings: 1 },
        true,
        ["r"],
        reviews,
        noFetch,
      ),
      said,
    );
  }
});

test("settle: an unreadable head withdraws the approval, lifts nothing, and says why", async () => {
  const { reviews, log } = recorder();
  assertEquals(
    await settle({ kind: "none" }, true, ["r"], reviews, noFetch),
    "made no decision: could not read the pull request's head",
  );
  assertEquals(log, ["withdraw keep=-"]);
});

test("settle: a held run withdraws the approval, lifts the request, and says why", async () => {
  const { reviews, log, messages } = recorder();
  assertEquals(
    await settle(
      { kind: "held", reason: "the review's gate failed" },
      true,
      ["r"],
      reviews,
      noFetch,
    ),
    "did not approve: the review's gate failed",
  );
  assertEquals(log, ["withdraw keep=-", "lift"]);
  assertStringIncludes(messages[0], "did not pass clean");
  assertStringIncludes(messages[1], "no open findings");
});

test("settle: a moved head keeps the head's own approval, and says why", async () => {
  const { reviews, log, messages } = recorder();
  assertEquals(
    await settle(
      { kind: "moved", head: B },
      true,
      ["r"],
      reviews,
      noFetch,
    ),
    "made no decision: the pull request has new commits since the review",
  );
  assertEquals(log, [`withdraw keep=${B}`]);
  // New commits, not a failed review, are why they go.
  assertStringIncludes(messages[0], "New commits since");
});

test("settle: an idle run touches nothing", async () => {
  const { reviews, log } = recorder();
  assertEquals(
    await settle(
      { kind: "idle" },
      false,
      ["r"],
      reviews,
      noFetch,
    ),
    undefined,
  );
  assertEquals(log, []);
});

test("clearStale: once per scope, keeping the head's approval", async () => {
  const { reviews, log } = recorder({ head: B });
  const scope: StaleScope = {};
  await clearStale(scope, reviews, noFetch);
  await clearStale(scope, reviews, noFetch);
  assertEquals(log, [`withdraw keep=${B}`]);
  // Another scope — another panel or validation — clears afresh, and nothing
  // is remembered beyond the scope itself.
  await clearStale({}, reviews, noFetch);
  assertEquals(log.length, 2);
});

test("ApprovalSettings: request changes is off until asked, and can be turned back off", () => {
  assertEquals(new ApprovalSettings().requestChanges_(), false);
  assertEquals(new ApprovalSettings().requestChanges().requestChanges_(), true);
  assertEquals(
    new ApprovalSettings().requestChanges().requestChanges(false)
      .requestChanges_(),
    false,
  );
});
