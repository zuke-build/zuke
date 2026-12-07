// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

import { test } from "../../../tests/_testing.ts";
import { assertEquals } from "../../../tests/_assert.ts";
import {
  ApprovalSettings,
  clearStale,
  decide,
  settle,
} from "../src/approval.ts";
import type { PullReviewPost, PullReviews } from "../src/hosts/types.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

const noFetch = (() => Promise.reject(new Error("unused"))) as typeof fetch;

/** A fake {@link PullReviews} logging every call, answering as configured. */
function recorder(
  options: { head?: string; post?: PullReviewPost; key?: string } = {},
) {
  const log: string[] = [];
  const reviews: PullReviews = {
    key: options.key ?? "pr",
    head: () => Promise.resolve(options.head ?? A),
    approve(sha) {
      log.push(`approve ${sha}`);
      return Promise.resolve(options.post ?? "posted");
    },
    requestChanges(sha, body) {
      log.push(`changes ${sha} ${body.includes("2 open findings")}`);
      return Promise.resolve(options.post ?? "posted");
    },
    withdraw(_message, _doFetch, keep) {
      log.push(`withdraw keep=${keep ?? "-"}`);
      return Promise.resolve(0);
    },
  };
  return { reviews, log };
}

test("decide: every reviewer clean on one commit approves it", () => {
  assertEquals(
    decide([
      { head: A, findings: 0, complete: true },
      { head: A, findings: 0, complete: true },
    ]),
    { kind: "approve", head: A },
  );
});

test("decide: open findings request changes, summed across reviewers, even beside a skip", () => {
  assertEquals(
    decide([
      { head: A, findings: 1, complete: true },
      {},
      { head: A, findings: 1, complete: false },
    ]),
    { kind: "changes", head: A, findings: 2 },
  );
});

test("decide: nothing is decided without a whole, clean review of one commit", () => {
  // A skipped member, a truncated diff, an unknown head, two heads.
  assertEquals(decide([{ head: A, findings: 0, complete: true }, {}]), {
    kind: "none",
  });
  assertEquals(decide([{ head: A, findings: 0, complete: false }]), {
    kind: "none",
  });
  assertEquals(decide([{ findings: 0, complete: true }]), { kind: "none" });
  assertEquals(decide([{ findings: 3, complete: true }]), { kind: "none" });
  assertEquals(
    decide([
      { head: A, findings: 0, complete: true },
      { head: B, findings: 0, complete: true },
    ]),
    { kind: "none" },
  );
  assertEquals(
    decide([
      { head: A, findings: 1, complete: true },
      { head: B, findings: 1, complete: true },
    ]),
    { kind: "none" },
  );
  assertEquals(decide([]), { kind: "none" });
});

test("settle: a clean run approves and leaves the rest alone", async () => {
  const { reviews, log } = recorder();
  const problem = await settle(
    { kind: "approve", head: A },
    new ApprovalSettings(),
    ["security review"],
    reviews,
    noFetch,
  );
  assertEquals(problem, undefined);
  assertEquals(log, [`approve ${A}`]);
});

test("settle: an approval that did not land withdraws the rest, keeping the current head's", async () => {
  const moved = recorder({ post: "moved", head: B });
  assertEquals(
    await settle(
      { kind: "approve", head: A },
      new ApprovalSettings(),
      ["r"],
      moved.reviews,
      noFetch,
    ),
    "did not approve: the pull request has new commits since the review",
  );
  assertEquals(moved.log, [`approve ${A}`, `withdraw keep=${B}`]);
  const refused = recorder({ post: "refused" });
  assertEquals(
    await settle(
      { kind: "approve", head: A },
      new ApprovalSettings(),
      ["r"],
      refused.reviews,
      noFetch,
    ),
    "could not approve the pull request (the host refused)",
  );
});

test("settle: findings withdraw the approval, and request changes only when asked", async () => {
  const plain = recorder();
  await settle(
    { kind: "changes", head: A, findings: 2 },
    new ApprovalSettings(),
    ["r"],
    plain.reviews,
    noFetch,
  );
  assertEquals(plain.log, ["withdraw keep=-"]);
  const asked = recorder();
  assertEquals(
    await settle(
      { kind: "changes", head: A, findings: 2 },
      new ApprovalSettings().requestChanges(),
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
        new ApprovalSettings().requestChanges(),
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
    new ApprovalSettings().requestChanges(),
    ["r"],
    reviews,
    noFetch,
  );
  assertEquals(log, ["withdraw keep=-"]);
});

test("clearStale: once per run and pull request, keeping the head's approval", async () => {
  const { reviews, log } = recorder({ head: B, key: "stale-pr" });
  await clearStale("run-1", reviews, noFetch);
  await clearStale("run-1", reviews, noFetch);
  assertEquals(log, [`withdraw keep=${B}`]);
  await clearStale("run-2", reviews, noFetch);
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
