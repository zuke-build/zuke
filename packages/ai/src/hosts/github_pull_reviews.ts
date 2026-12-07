// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * GitHub pull-request reviews as a reviewer's decision: the `APPROVE` review a
 * reviewer set to `.approve()` submits when its review is clean, the
 * `REQUEST_CHANGES` review it submits while findings are open, and the
 * dismissal of an approval a later run no longer backs. GitHub counts only an
 * account's latest decision, so an approval after a request for changes
 * replaces it, and the other way round.
 *
 * Every decision is pinned to a commit (`commit_id`) and submitted only while
 * that commit is still the pull request's head, so a push that lands while the
 * review runs is never judged on the strength of a review that did not see it.
 * Only reviews that are the token's own **and** open with a
 * {@link pullReviewMarker} are read as the reviewer's. The marker alone could
 * be planted, so authorship is the shared {@link ownAuthor} rule the comments
 * use; dismissing an approval that is not ours is the safe way to err.
 *
 * Every operation here is total: a decision is a courtesy on top of the
 * review, and a host that refuses one must never fail it.
 *
 * @module
 */

import { dig } from "../json.ts";
import type { GithubContext } from "./github.ts";
import { selfLogin } from "./github.ts";
import { GITHUB_API as API, githubHeaders } from "./github_api.ts";
import { headSha } from "./github_threads.ts";
import {
  type HostComment,
  ownAuthor,
  paginateLinked,
  type PullReviewPost,
  type PullReviews,
} from "./types.ts";

/** The decision a review records, as GitHub's review `event` names it. */
type DecisionEvent = "APPROVE" | "REQUEST_CHANGES";

/**
 * The hidden marker a decision's body opens with, naming the decision — so a
 * review that was later dismissed still tells an approval from a request.
 */
export function pullReviewMarker(event: DecisionEvent): string {
  return `<!-- zuke-ai-decision:${event} -->`;
}

/** The decision the marker opening `body` names, or `undefined`. */
function markedEvent(body: string): DecisionEvent | undefined {
  for (const event of ["APPROVE", "REQUEST_CHANGES"] as const) {
    if (body.startsWith(`${pullReviewMarker(event)}\n`)) return event;
  }
  return undefined;
}

/** The review states a decision can be in. */
type DecisionState = "APPROVED" | "CHANGES_REQUESTED" | "DISMISSED";

/** The states {@link toDecision} keeps; a plain `COMMENTED` is none. */
const STATES: readonly string[] = [
  "APPROVED",
  "CHANGES_REQUESTED",
  "DISMISSED",
];

/** Whether `value` is a {@link DecisionState}. */
function isDecisionState(value: unknown): value is DecisionState {
  return typeof value === "string" && STATES.includes(value);
}

/** One review on the pull request, as far as decisions need it. */
interface Decision {
  /** The review's id, which a dismissal addresses. */
  id: number;
  /** The decision the review's marker names. */
  event: DecisionEvent;
  /** The review's state. */
  state: DecisionState;
  /** The commit the review was submitted on. */
  commit: string;
  /** The review, in the shape the shared authorship rule reads. */
  comment: HostComment;
}

/** Map one review API item to a {@link Decision}, when it is one. */
function toDecision(item: unknown): Decision | undefined {
  const id = dig(item, "id");
  const body = dig(item, "body");
  const commit = dig(item, "commit_id");
  const state = dig(item, "state");
  if (!isDecisionState(state)) return undefined;
  if (typeof id !== "number" || typeof body !== "string") return undefined;
  if (typeof commit !== "string") return undefined;
  const event = markedEvent(body);
  if (event === undefined) return undefined;
  const login = dig(item, "user", "login");
  return {
    id,
    event,
    state,
    commit,
    comment: {
      id,
      body,
      author: typeof login === "string" ? login : "",
      association: "",
      bot: dig(item, "user", "type") === "Bot",
    },
  };
}

/**
 * The token's own decisions on the pull request, oldest first: reviews that
 * open with a {@link pullReviewMarker} and are authored by a bot or by the
 * login the token authenticates as — resolved only when a marked review is not
 * a bot's, as `findOwn` does for comments.
 */
async function ownDecisions(
  context: GithubContext,
  doFetch: typeof fetch,
): Promise<Decision[]> {
  const marked: Decision[] = [];
  await paginateLinked(
    `${API}/repos/${context.owner}/${context.repo}/pulls/${context.pull}` +
      `/reviews?per_page=100`,
    githubHeaders(context.token),
    "GitHub",
    doFetch,
    (item) => {
      const decision = toDecision(item);
      if (decision !== undefined) marked.push(decision);
    },
  );
  if (marked.every((decision) => decision.comment.bot)) return marked;
  const self = await selfLogin(context.token, doFetch);
  return marked.filter((decision) => ownAuthor(decision.comment, self));
}

/** Submit a review of `sha`; `true` when GitHub accepted it. */
async function submit(
  context: GithubContext,
  event: DecisionEvent,
  sha: string,
  body: string,
  doFetch: typeof fetch,
): Promise<boolean> {
  const response = await doFetch(
    `${API}/repos/${context.owner}/${context.repo}/pulls/${context.pull}` +
      `/reviews`,
    {
      method: "POST",
      headers: githubHeaders(context.token),
      body: JSON.stringify({
        commit_id: sha,
        event,
        body: `${pullReviewMarker(event)}\n${body}`,
      }),
    },
  );
  await response.body?.cancel();
  return response.ok;
}

/** Dismiss the review `id` with `message`; `true` when GitHub accepted it. */
async function dismiss(
  context: GithubContext,
  id: number,
  message: string,
  doFetch: typeof fetch,
): Promise<boolean> {
  const response = await doFetch(
    `${API}/repos/${context.owner}/${context.repo}/pulls/${context.pull}` +
      `/reviews/${id}/dismissals`,
    {
      method: "PUT",
      headers: githubHeaders(context.token),
      body: JSON.stringify({ message, event: "DISMISS" }),
    },
  );
  await response.body?.cancel();
  return response.ok;
}

/** The GitHub {@link PullReviews} of one pull request. */
export function githubPullReviews(context: GithubContext): PullReviews {
  const head = async (doFetch: typeof fetch) => {
    try {
      return await headSha(context, doFetch);
    } catch {
      return undefined;
    }
  };
  /**
   * Submit `event` on `sha` unless `done` says the token's latest decision
   * already stands for it — the one flow both decisions share.
   */
  const decide = async (
    event: DecisionEvent,
    sha: string,
    body: string,
    doFetch: typeof fetch,
    done: (latest: Decision) => boolean,
  ): Promise<PullReviewPost> => {
    const now = await head(doFetch);
    if (now === undefined) return "refused";
    if (now !== sha) return "moved";
    try {
      const latest = (await ownDecisions(context, doFetch)).at(-1);
      if (latest !== undefined && done(latest)) return "posted";
      return await submit(context, event, sha, body, doFetch)
        ? "posted"
        : "refused";
    } catch {
      return "refused";
    }
  };
  return {
    key: `github\n${context.owner}/${context.repo}\n${context.pull}`,
    head,
    approve: (sha, body, doFetch) =>
      decide(
        "APPROVE",
        sha,
        body,
        doFetch,
        (latest) =>
          latest.event === "APPROVE" && latest.state === "APPROVED" &&
          latest.commit === sha,
      ),
    // A request a maintainer dismissed is left dismissed on that commit: the
    // next push is a new commit, and a fresh request then stands for it.
    requestChanges: (sha, body, doFetch) =>
      decide(
        "REQUEST_CHANGES",
        sha,
        body,
        doFetch,
        (latest) =>
          latest.event === "REQUEST_CHANGES" &&
          (latest.state === "CHANGES_REQUESTED" ||
            (latest.state === "DISMISSED" && latest.commit === sha)),
      ),
    async withdraw(message, doFetch, keep) {
      let withdrawn = 0;
      try {
        for (const decision of await ownDecisions(context, doFetch)) {
          if (decision.state !== "APPROVED" || decision.commit === keep) {
            continue;
          }
          if (await dismiss(context, decision.id, message, doFetch)) {
            withdrawn++;
          }
        }
      } catch {
        // A listing GitHub refused leaves what it could not read in place.
      }
      return withdrawn;
    },
  };
}
