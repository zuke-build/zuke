// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The reviewer's decision on the pull request — what `.approve()` turns on.
 *
 * A clean review approves the pull request; a review with open findings
 * withdraws that approval and, under `.requestChanges()`, requests changes; a
 * run with nothing open that still cannot approve — it did not review the whole
 * change, its gate failed, or a maintainer accepted a finding — withdraws the
 * approval, lifts its own request for changes, and says why. The hosts count
 * only an account's latest decision, so an approval after a request for changes
 * replaces it, and the other way round.
 *
 * The decision is made for the whole run — a reviewer alone, or the panel of
 * reviewers on one target — and pinned to the commit that was reviewed, so a
 * push that lands meanwhile is never approved on the strength of a review
 * that did not see it. Every step is best-effort: a host refusing a decision
 * warns and never fails the review.
 *
 * @module
 */

import type { PullHead, PullReviews } from "./hosts/types.ts";

/** Fluent settings for `Reviewer.approve`. */
export class ApprovalSettings {
  #requestChanges = false;

  /**
   * Also request changes while the review has open findings — any finding,
   * gating or not — so the pull request shows "changes requested" until a
   * clean review replaces it with an approval.
   */
  requestChanges(enabled = true): this {
    this.#requestChanges = enabled;
    return this;
  }

  /** Whether `.requestChanges()` is set. */
  requestChanges_(): boolean {
    return this.#requestChanges;
  }
}

/**
 * What one reviewer's run established, filled in as the review goes: the commit
 * it reviewed, the findings it left open, the findings a maintainer accepted,
 * and whether it saw the whole diff. Absent fields mean the review never got
 * that far.
 */
export interface ReviewFacts {
  /** The pull request's head commit the reviewed diff came from. */
  head?: string;
  /** The findings still open once the review settled. */
  findings?: number;
  /**
   * The findings a maintainer accepted: known issues left in the change on
   * purpose. Not open, so they request no changes, but a person decided to
   * keep them, so a person approves. A finding fixed, refuted, or dismissed
   * on a rebuttal is resolved and does not count. Kept by id, since a panel's
   * members each see the others' accepted findings too.
   */
  accepted?: ReadonlySet<string>;
  /**
   * Whether the review saw the whole diff: nothing truncated, and no changed
   * file left out by the include and exclude globs.
   */
  complete?: boolean;
  /**
   * Whether the review's gate tripped. The gate judges the model's score and
   * severity, not its findings list, so a review can fail with no finding
   * open; a failed review never approves.
   */
  tripped?: boolean;
}

/** What a run decides for the pull request. */
export type PullDecision =
  | { kind: "approve"; head: string; base: string }
  | { kind: "changes"; head: string; findings: number }
  /** The head moved past the reviewed commit; a newer run decides. */
  | { kind: "moved"; head: string }
  /**
   * The head could not be read, so nothing is known about it: withdraw any
   * approval.
   */
  | { kind: "none" }
  /**
   * Nothing is open on the head, but the run cannot approve it, for
   * `reason`: withdraw any approval and lift the request for changes.
   */
  | { kind: "held"; reason: string }
  /** No reviewer reviewed anything: leave the pull request as it is. */
  | { kind: "idle" };

/**
 * The run's decision from every reviewer's facts — one for a reviewer alone,
 * one per member for a panel, with a member that never reported counted as
 * `{}` — against `now`, the pull request's head now. Any open finding on
 * the head requests changes; an approval needs every reviewer to have
 * reviewed the whole diff of the head, left nothing open, passed its gate,
 * and had no finding accepted by a maintainer.
 */
export function decide(
  facts: readonly ReviewFacts[],
  now: PullHead | undefined,
): PullDecision {
  if (facts.every((fact) => fact.findings === undefined)) {
    return { kind: "idle" };
  }
  if (now === undefined) return { kind: "none" };
  const current = now.sha;
  const reviewed = facts.filter((fact) => fact.head !== undefined);
  if (reviewed.some((fact) => fact.head !== current)) {
    return { kind: "moved", head: current };
  }
  let findings = 0;
  for (const fact of reviewed) findings += fact.findings ?? 0;
  if (findings > 0) return { kind: "changes", head: current, findings };
  const reason = holdReason(facts);
  return reason === undefined
    ? { kind: "approve", head: current, base: now.base }
    : { kind: "held", reason };
}

/**
 * Why a run with nothing open on the head still cannot approve it, or
 * `undefined` when it can. Every fact has the head by now, or none.
 */
function holdReason(facts: readonly ReviewFacts[]): string | undefined {
  if (facts.some((fact) => fact.head === undefined)) {
    return "a reviewer did not review the pull request's head";
  }
  if (facts.some((fact) => fact.complete !== true)) {
    return "the review did not see the whole diff";
  }
  if (facts.some((fact) => fact.tripped === true)) {
    return "the review's gate failed";
  }
  const ids = new Set(facts.flatMap((fact) => [...fact.accepted ?? []]));
  const accepted = ids.size;
  if (accepted > 0) {
    const what = accepted === 1 ? "1 finding" : `${accepted} findings`;
    return `a maintainer accepted ${what}, so a person approves`;
  }
  return undefined;
}

/** What withdrawn approvals and lifted requests say, by why. */
const STALE =
  "New commits since the Zuke AI review approved this pull request.";
const UNBACKED =
  "The latest Zuke AI review did not pass clean, so its approval is withdrawn.";
const RESOLVED =
  "The latest Zuke AI review has no open findings, so its request for " +
  "changes is lifted.";

/** Why a decision was not made, or not kept, when the head moved on. */
const MOVED = "the pull request has new commits since the review";

/** Why no decision is submitted on a pull request the token itself opened. */
const AUTHOR = "the pull request was opened by the account the review " +
  "posts as, and the host does not let a pull request's author review it";

/**
 * Where {@link clearStale} remembers that it ran: a panel, whose members share
 * one clearing, or a lone reviewer's single validation. The memo lives and
 * dies with its scope, so nothing outlives the run.
 */
export interface StaleScope {
  /** The clearing already started in this scope, once one has. */
  stale?: Promise<void>;
}

/**
 * Withdraw approvals on any commit but the pull request's current head, once
 * per `scope`: a push since then means they stand for code no review saw.
 */
export function clearStale(
  scope: StaleScope,
  reviews: PullReviews,
  doFetch: typeof fetch,
): Promise<void> {
  scope.stale ??= (async () => {
    const head = await reviews.head(doFetch);
    await reviews.withdraw(STALE, doFetch, head?.sha);
  })();
  return scope.stale;
}

/** The body of an approval of `head` by the reviewers `names`. */
function approvalBody(names: readonly string[], head: string): string {
  return `✅ Zuke AI review (${names.join(", ")}) passed on \`${head}\` ` +
    "with no open findings.";
}

/** The body of a request for changes at `head`. */
function changesBody(findings: number, head: string): string {
  const what = findings === 1 ? "1 open finding" : `${findings} open findings`;
  return `Zuke AI review has ${what} on \`${head}\`; see its comment. A ` +
    "review that passes clean replaces this with an approval.";
}

/**
 * Carry out `decision` on the pull request, requesting changes for open
 * findings only when `requestChanges` is set, and answering a line for the
 * console when something did not go as decided. Never throws.
 */
export async function settle(
  decision: PullDecision,
  requestChanges: boolean,
  names: readonly string[],
  reviews: PullReviews,
  doFetch: typeof fetch,
): Promise<string | undefined> {
  switch (decision.kind) {
    case "idle":
      return undefined;
    case "moved":
      // Only what stands for an older commit goes: the head's own approval,
      // if any, is a newer run's. They go because of the new commits, not
      // because a review failed.
      await reviews.withdraw(STALE, doFetch, decision.head);
      return `made no decision: ${MOVED}`;
    case "approve": {
      const risk = await reviews.staleApprovalRisk(decision.base, doFetch);
      if (risk !== undefined) {
        await reviews.withdraw(UNBACKED, doFetch);
        await reviews.lift(RESOLVED, doFetch);
        return `did not approve: ${risk}`;
      }
      const posted = await reviews.approve(
        decision.head,
        approvalBody(names, decision.head),
        doFetch,
      );
      // The token opened the pull request, so it never held a decision on it.
      if (posted === "author") return `did not approve: ${AUTHOR}`;
      if (posted === "posted") {
        // A push that landed between the host's head check and the approval
        // has already had its stale approvals dismissed, so GitHub would
        // leave this one standing for code no review saw.
        // A head that cannot be read cannot confirm the approval either.
        const after = (await reviews.head(doFetch))?.sha;
        if (after === decision.head) return undefined;
        if (after === undefined) {
          await reviews.withdraw(UNBACKED, doFetch);
          return "withdrew the approval: could not confirm the pull " +
            "request's head after approving";
        }
        await reviews.withdraw(STALE, doFetch, after);
        return `withdrew the approval: ${MOVED}`;
      }
      await reviews.withdraw(
        posted === "moved" ? STALE : UNBACKED,
        doFetch,
        (await reviews.head(doFetch))?.sha,
      );
      // A refusal leaves the reviewed head without an approval, but nothing
      // is open on it; a moved head is the newer run's to decide.
      if (posted === "refused") await reviews.lift(RESOLVED, doFetch);
      return posted === "moved"
        ? `did not approve: ${MOVED}`
        : "could not approve the pull request (the host refused)";
    }
    case "none":
      await reviews.withdraw(UNBACKED, doFetch);
      return "made no decision: could not read the pull request's head";
    case "held":
      await reviews.withdraw(UNBACKED, doFetch);
      await reviews.lift(RESOLVED, doFetch);
      return `did not approve: ${decision.reason}`;
    case "changes": {
      await reviews.withdraw(UNBACKED, doFetch);
      if (!requestChanges) return undefined;
      const posted = await reviews.requestChanges(
        decision.head,
        changesBody(decision.findings, decision.head),
        doFetch,
      );
      if (posted === "posted") return undefined;
      if (posted === "author") return `did not request changes: ${AUTHOR}`;
      return posted === "moved"
        ? `did not request changes: ${MOVED}`
        : "could not request changes on the pull request (the host refused)";
    }
  }
}
