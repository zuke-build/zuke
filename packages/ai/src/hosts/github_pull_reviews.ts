// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * GitHub pull-request reviews as a reviewer's decision: the `APPROVE` review a
 * reviewer set to `.approve()` submits when its review is clean, the
 * `REQUEST_CHANGES` review it submits while findings are open, the dismissal of
 * an approval a later run no longer backs, and of its own request for changes
 * once nothing is open. GitHub counts only an account's latest decision, so an
 * approval after a request for changes replaces it, and the other way round.
 *
 * Every decision is pinned to a commit (`commit_id`) and submitted only while
 * that commit is still the pull request's head, so a push that lands while the
 * review runs is never judged on the strength of a review that did not see it.
 * Only reviews that are the token's own **and** open with a
 * {@link pullReviewMarker} are read as the reviewer's. The marker alone could
 * be planted, and so could a review by another bot, so authorship is the very
 * login the token authenticates as — not the "any bot" rule comments use, since
 * a decision is what a merge rule counts. Only when that login cannot be read
 * does withdrawing fall back to every bot's marked approvals: dismissing an
 * approval that is not ours is the safe way to err. Lifting a request for
 * changes never falls back: that one errs the unsafe way.
 *
 * Every operation here is total: a decision is a courtesy on top of the
 * review, and a host that refuses one must never fail it.
 *
 * @module
 */

import { dig } from "../json.ts";
import type { GithubContext } from "./github.ts";
import {
  GITHUB_API as API,
  githubHeaders,
  githubPullUrl,
  graphql,
  pullField,
  readPull,
} from "./github_api.ts";
import {
  type HostComment,
  ownAuthor,
  paginateLinked,
  type PullHead,
  type PullReviewPost,
  type PullReviews,
} from "./types.ts";

/** The decisions a review records, as GitHub's review `event` names them. */
const EVENTS = ["APPROVE", "REQUEST_CHANGES"] as const;

/** The decision a review records, as {@link EVENTS} lists them. */
type DecisionEvent = typeof EVENTS[number];

/**
 * The hidden marker a decision's body opens with, naming the decision — so a
 * review that was later dismissed still tells an approval from a request.
 */
export function pullReviewMarker(event: DecisionEvent): string {
  return `<!-- zuke-ai-decision:${event} -->`;
}

/** The decision the marker opening `body` names, or `undefined`. */
function markedEvent(body: string): DecisionEvent | undefined {
  for (const event of EVENTS) {
    if (body.startsWith(`${pullReviewMarker(event)}\n`)) return event;
  }
  return undefined;
}

/** The states {@link toDecision} keeps; a plain `COMMENTED` is none. */
const STATES = ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"] as const;

/** The review states a decision can be in, as {@link STATES} lists them. */
type DecisionState = typeof STATES[number];

/** Whether `value` is a {@link DecisionState}. */
function isDecisionState(value: unknown): value is DecisionState {
  return STATES.some((state) => state === value);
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
 * The login the token authenticates as, or `undefined`. GraphQL's `viewer`
 * answers for an App installation token and the Actions token, where REST's
 * `/user` refuses both.
 */
async function viewerLogin(
  context: GithubContext,
  doFetch: typeof fetch,
): Promise<string | undefined> {
  const { data } = await graphql(
    context,
    doFetch,
    "query { viewer { login } }",
    {},
  );
  const login = dig(data, "viewer", "login");
  return typeof login === "string" && login !== "" ? login : undefined;
}

/**
 * Whether the account `author` — a bot when `bot` — is `self`. A bot's login
 * carries the `[bot]` suffix, which the viewer's login may lack.
 */
function isSelf(author: string, bot: boolean, self: string): boolean {
  return author === self || (bot && author === `${self}[bot]`);
}

/** Whether `decision` was submitted by `self`. */
function bySelf(decision: Decision, self: string): boolean {
  return isSelf(decision.comment.author, decision.comment.bot, self);
}

/** The account that opened a pull request. */
interface Opener {
  /** Its login, with the `[bot]` suffix when it is a bot. */
  login: string;
  /** Whether GitHub types the account as a bot. */
  bot: boolean;
}

/** The marked reviews on a pull request, and who the token is. */
interface MarkedDecisions {
  /** Reviews that open with a {@link pullReviewMarker}, oldest first. */
  marked: Decision[];
  /**
   * The login the token authenticates as, or `undefined` when it cannot be
   * read; each caller decides what an unknown login means for it.
   */
  self: string | undefined;
}

/** The reviews on the pull request that open with a {@link pullReviewMarker}. */
async function markedReviews(
  context: GithubContext,
  doFetch: typeof fetch,
): Promise<Decision[]> {
  const marked: Decision[] = [];
  await paginateLinked(
    `${githubPullUrl(context)}/reviews?per_page=100`,
    githubHeaders(context.token),
    "GitHub",
    doFetch,
    (item) => {
      const decision = toDecision(item);
      if (decision !== undefined) marked.push(decision);
    },
  );
  return marked;
}

/**
 * The marked reviews on the pull request and the token's login. The login is
 * only looked up when there is a marked review to judge.
 */
async function markedDecisions(
  context: GithubContext,
  doFetch: typeof fetch,
): Promise<MarkedDecisions> {
  const marked = await markedReviews(context, doFetch);
  if (marked.length === 0) return { marked, self: undefined };
  return { marked, self: await viewerLogin(context, doFetch) };
}

/** Why an approval could outlive its commit here, and the setting to fix it. */
const KEEPS_STALE = "the base branch's rules do not dismiss stale approvals " +
  "when new commits are pushed, so an approval could outlive the commit it " +
  'was given for — turn on "Dismiss stale pull request approvals when new ' +
  'commits are pushed" in a ruleset on the base branch';

/** Why an approval is refused when the pull request's base branch is unknown. */
const NO_BASE = "could not read the pull request's base branch, so whether " +
  "its rules dismiss stale approvals on push is unknown";

/** Why an approval is refused when the base branch's rules cannot be read. */
const NO_RULES = "could not read the base branch's rules, so whether they " +
  "dismiss stale approvals on push is unknown";

/**
 * Why an approval on `base` could outlive its commit, or `undefined` when
 * the base's rules dismiss stale approvals when new commits are pushed — a
 * ruleset's `pull_request` rule with `dismiss_stale_reviews_on_push`. Classic
 * branch protection is not readable without admin rights, so it does not
 * count. A base or rules that cannot be read are their own reasons, so a
 * maintainer whose rules are already right is not told to change them.
 */
async function staleRisk(
  context: GithubContext,
  base: string,
  doFetch: typeof fetch,
): Promise<string | undefined> {
  if (base === "") return NO_BASE;
  let dismisses = false;
  try {
    await paginateLinked(
      `${API}/repos/${context.owner}/${context.repo}/rules/branches/` +
        `${encodeURIComponent(base)}?per_page=100`,
      githubHeaders(context.token),
      "GitHub",
      doFetch,
      (rule) => {
        dismisses ||= dig(rule, "type") === "pull_request" &&
          dig(rule, "parameters", "dismiss_stale_reviews_on_push") === true;
      },
    );
  } catch {
    return NO_RULES;
  }
  return dismisses ? undefined : KEEPS_STALE;
}

/**
 * Send `payload` as JSON with `method` to the pull request's reviews,
 * `suffix` below them; `true` when GitHub accepted it.
 */
async function send(
  context: GithubContext,
  method: "POST" | "PUT",
  suffix: string,
  payload: Record<string, string>,
  doFetch: typeof fetch,
): Promise<boolean> {
  const response = await doFetch(
    `${githubPullUrl(context)}/reviews${suffix}`,
    {
      method,
      headers: githubHeaders(context.token),
      body: JSON.stringify(payload),
    },
  );
  await response.body?.cancel();
  return response.ok;
}

/** Submit a review of `sha`; `true` when GitHub accepted it. */
function submit(
  context: GithubContext,
  event: DecisionEvent,
  sha: string,
  body: string,
  doFetch: typeof fetch,
): Promise<boolean> {
  return send(context, "POST", "", {
    commit_id: sha,
    event,
    body: `${pullReviewMarker(event)}\n${body}`,
  }, doFetch);
}

/** Dismiss the review `id` with `message`; `true` when GitHub accepted it. */
function dismiss(
  context: GithubContext,
  id: number,
  message: string,
  doFetch: typeof fetch,
): Promise<boolean> {
  return send(
    context,
    "PUT",
    `/${id}/dismissals`,
    { message, event: "DISMISS" },
    doFetch,
  );
}

/**
 * Dismiss the token's own marked reviews that `pick` chooses, with `message`;
 * answers how many were dismissed. When the token's login cannot be read,
 * `unknown` says which reviews count as its own instead.
 */
async function dismissOwn(
  context: GithubContext,
  pick: (decision: Decision) => boolean,
  unknown: (decision: Decision) => boolean,
  message: string,
  doFetch: typeof fetch,
): Promise<number> {
  let dismissed = 0;
  try {
    const { marked, self } = await markedDecisions(context, doFetch);
    const ours = marked.filter((d) =>
      self === undefined ? unknown(d) : bySelf(d, self)
    );
    for (const decision of ours) {
      if (!pick(decision)) continue;
      if (await dismiss(context, decision.id, message, doFetch)) dismissed++;
    }
  } catch {
    // A listing GitHub refused leaves what it could not read in place.
  }
  return dismissed;
}

/** The GitHub {@link PullReviews} of one pull request. */
export function githubPullReviews(context: GithubContext): PullReviews {
  /** The head and base, plus who opened the pull request, when known. */
  const state = async (
    doFetch: typeof fetch,
  ): Promise<(PullHead & { opener?: Opener }) | undefined> => {
    try {
      const pull = await readPull(context, doFetch);
      const sha = pullField(pull, "head", "sha");
      if (sha === undefined) return undefined;
      const base = pullField(pull, "base", "ref") ?? "";
      const login = pullField(pull, "user", "login");
      return login === undefined ? { sha, base } : {
        sha,
        base,
        opener: { login, bot: dig(pull, "user", "type") === "Bot" },
      };
    } catch {
      return undefined;
    }
  };
  const head = async (
    doFetch: typeof fetch,
  ): Promise<PullHead | undefined> => {
    const now = await state(doFetch);
    return now === undefined ? undefined : { sha: now.sha, base: now.base };
  };
  /**
   * Submit `event` on `sha` unless `done` says the token's latest decision
   * already stands for it — the one flow both decisions share.
   */
  const submitUnlessStanding = async (
    event: DecisionEvent,
    sha: string,
    body: string,
    doFetch: typeof fetch,
    done: (latest: Decision) => boolean,
  ): Promise<PullReviewPost> => {
    const now = await state(doFetch);
    if (now === undefined) return "refused";
    if (now.sha !== sha) return "moved";
    try {
      const self = await viewerLogin(context, doFetch);
      // GitHub refuses any review by the pull request's own author, so one
      // the token opened is not sent a decision it would only refuse.
      const { opener } = now;
      if (
        self !== undefined && opener !== undefined &&
        isSelf(opener.login, opener.bot, self)
      ) {
        return "author";
      }
      const marked = await markedReviews(context, doFetch);
      // An unknown login reads no review as ours: a decision another account
      // left must never stand in for the one this run would submit.
      const latest = self === undefined
        ? undefined
        : marked.filter((d) => bySelf(d, self)).at(-1);
      if (latest !== undefined && done(latest)) return "posted";
      return await submit(context, event, sha, body, doFetch)
        ? "posted"
        : "refused";
    } catch {
      return "refused";
    }
  };
  return {
    head,
    staleApprovalRisk: (base, doFetch) => staleRisk(context, base, doFetch),
    approve: (sha, body, doFetch) =>
      submitUnlessStanding(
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
      submitUnlessStanding(
        "REQUEST_CHANGES",
        sha,
        body,
        doFetch,
        (latest) =>
          latest.event === "REQUEST_CHANGES" &&
          (latest.state === "CHANGES_REQUESTED" ||
            (latest.state === "DISMISSED" && latest.commit === sha)),
      ),
    // An unknown login withdraws every bot's marked approvals, the shared
    // {@link ownAuthor} rule: dismissing an approval that is not ours is the
    // safe way to err.
    withdraw: (message, doFetch, keep) =>
      dismissOwn(
        context,
        (d) => d.state === "APPROVED" && d.commit !== keep,
        (d) => ownAuthor(d.comment, undefined),
        message,
        doFetch,
      ),
    // An unknown login lifts nothing: a request that is not ours may be what
    // holds the pull request back.
    lift: (message, doFetch) =>
      dismissOwn(
        context,
        (d) => d.state === "CHANGES_REQUESTED",
        () => false,
        message,
        doFetch,
      ),
  };
}
