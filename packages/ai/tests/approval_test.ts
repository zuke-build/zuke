// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals, assertStringIncludes } from "../../../tests/_assert.ts";
import {
  ApprovalSettings,
  clearStale,
  decide,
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
  options: { head?: string; post?: PullReviewPost; stale?: boolean } = {},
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
    head: () => Promise.resolve(at(options.head ?? A)),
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
  };
  return { reviews, log, messages };
}

/** Facts of a whole, clean review of `head`. */
const clean = (head = A) => ({ head, findings: 0, closed: 0, complete: true });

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
      { head: A, findings: 1, closed: 0, complete: true },
      {},
      { head: A, findings: 1, closed: 0, complete: false },
    ], at(A)),
    { kind: "changes", head: A, findings: 2 },
  );
});

test("decide: a finding a person closed blocks the approval but requests nothing", () => {
  assertEquals(
    decide(
      [clean(), { head: A, findings: 0, closed: 1, complete: true }],
      at(A),
    ),
    { kind: "none" },
  );
});

test("decide: a review whose gate tripped never approves, even with no finding open", () => {
  // The gate judges score and severity, so it can fail a review that lists
  // no finding at all.
  assertEquals(decide([clean(), { ...clean(), tripped: true }], at(A)), {
    kind: "none",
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
    decide([{ head: A, findings: 2, closed: 0, complete: true }], at(B)),
    { kind: "moved", head: B },
  );
});

test("decide: no reviewer reviewed anything, so the pull request is left alone", () => {
  assertEquals(decide([{}, {}], at(A)), { kind: "idle" });
  assertEquals(decide([], at(A)), { kind: "idle" });
});

test("decide: nothing approves without a whole, clean review of the head", () => {
  // A skipped member, a truncated diff, an unpinned diff, an unreadable head.
  assertEquals(decide([clean(), {}], at(A)), { kind: "none" });
  assertEquals(decide([{ ...clean(), complete: false }], at(A)), {
    kind: "none",
  });
  assertEquals(decide([{ findings: 0, closed: 0, complete: true }], at(A)), {
    kind: "none",
  });
  assertEquals(decide([{ findings: 3, closed: 0, complete: true }], at(A)), {
    kind: "none",
  });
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
  assertEquals(log, ["risk main", "withdraw keep=-"]);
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

test("settle: an undecided run withdraws the approval and requests nothing", async () => {
  const { reviews, log } = recorder();
  await settle(
    { kind: "none" },
    true,
    ["r"],
    reviews,
    noFetch,
  );
  assertEquals(log, ["withdraw keep=-"]);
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
