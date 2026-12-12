// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * The {@link ReviewHost} contract — what each per-host integration provides so
 * the {@link "../reviewer.ts".Reviewer} can post its assessment to a pull
 * (or merge) request without knowing which provider it's running on.
 *
 * @module
 */

import { EnvTasks } from "@zuke/core";
import type { CallerVerdict } from "../callers.ts";
import { AiReviewError } from "../errors.ts";
import { dig } from "../json.ts";

/** Read an environment variable, tolerating an absent `--allow-env` permission. */
export type EnvReader = (name: string) => string | undefined;

/** The default env reader: the process environment, `undefined` on denial. */
export function readEnv(name: string): string | undefined {
  return EnvTasks.get(name);
}

/**
 * How a reviewer's PR/MR comment is posted across runs: `"update"` keeps one
 * comment per reviewer, edited in place; `"append"` posts a fresh comment
 * every run, so earlier assessments — and their finding ids — remain on the
 * thread as history.
 */
export type CommentMode = "update" | "append";

/**
 * Post one PR/MR comment keyed by the hidden marker derived from `name` —
 * edited in place or appended per `mode` (default `"update"`). Closes over its
 * host-specific context — the reviewer never sees that shape.
 */
export type UpsertComment = (
  name: string,
  markdown: string,
  doFetch: typeof fetch,
  mode?: CommentMode,
) => Promise<void>;

/**
 * One comment on the pull/merge request, in the host-neutral shape the
 * discussion feature consumes. The `author`, `association`, and `bot` fields
 * are resolved by the host integration from the API's own metadata — never
 * from the comment text — so trust decisions made on them cannot be forged by
 * whoever wrote the body.
 */
export interface HostComment {
  /** The host's numeric id for the comment. */
  id: number;
  /** The raw Markdown body of the comment (untrusted text). */
  body: string;
  /**
   * The author's **stable** identifier, as reported by the host API — the one
   * trust is keyed on (`.trustAuthors(...)`, and each host's membership
   * lookup). It must be an identifier the account cannot re-point at will:
   * GitHub's `login`, GitLab's `username`, Azure's identity `id`, Bitbucket's
   * account `uuid`. A display alias (Bitbucket's `nickname`, Azure's
   * `displayName`) is self-assigned and not unique, so it belongs in
   * {@link displayName}, never here — keying trust on one would let an outsider
   * inherit a maintainer's standing by renaming themselves.
   */
  author: string;
  /**
   * A human-readable label for the author, when the host's stable identifier is
   * not itself readable. Used only for attribution in the report and the
   * adjudication prompt — never for a trust decision. Absent when `author` is
   * already the readable name.
   */
  displayName?: string;
  /**
   * The author's relationship to the repository as reported by the host API
   * (GitHub's `author_association`: `OWNER`, `MEMBER`, `COLLABORATOR`,
   * `CONTRIBUTOR`, `NONE`, …). Empty when the host does not report one.
   */
  association: string;
  /** Whether the author is a bot/app account (e.g. the reviewer itself). */
  bot: boolean;
  /**
   * Which stream the host read this comment from — `"review"` for a comment on
   * a file/line review thread, absent for a top-level pull-request comment.
   * Numeric ids are unique only **within** a stream, so anything keying a
   * comment to a finding by id must key on both.
   */
  kind?: "review";
}

/**
 * How a finding's review thread was last answered by the reviewer. `fixed`,
 * `dismissed`, `accepted` and `refuted` close the thread; `upheld` leaves it
 * open; `reopened` reverses an earlier close.
 */
export type ThreadOutcome =
  | "fixed"
  | "dismissed"
  | "accepted"
  | "upheld"
  | "reopened"
  | "refuted";

/** The raw material one review-comment listing yields. */
export interface ReviewComments {
  /** Every review comment on the pull request, host-neutral, in listing order. */
  comments: HostComment[];
  /** Review-comment id → the id of the comment it replies to. */
  parents: Map<number, number>;
  /** The identity the token authenticates as, for {@link ownAuthor}. */
  resolveSelf(): Promise<string | undefined>;
}

/** One finding's review thread, as it currently stands on the pull request. */
export interface FindingThread {
  /** The canonical finding fingerprint the root comment's marker declares. */
  id: string;
  /** The root comment's id — replies are posted against it. */
  rootId: number;
  /** Outcomes the reviewer has already replied into this thread, oldest first. */
  outcomes: ThreadOutcome[];
  /** Replies **not** authored by the reviewer — untrusted until filtered. */
  replies: HostComment[];
}

/**
 * How one thread write ended: `"created"` on success, `"rejected"` when the
 * host refused this one comment (an anchor it will not accept), `"stop"` when
 * the phase must halt immediately (rate limited, forbidden, server error).
 */
export type ThreadPost = "created" | "rejected" | "stop";

/**
 * The review-thread operations a host supports. Optional on
 * {@link ReviewHost}: a host without them cannot anchor findings inline, and
 * the reviewer falls back to the summary table with a note.
 */
export interface ReviewThreads {
  /** Every review comment on the pull request, with its reply parentage. */
  list(doFetch: typeof fetch): Promise<ReviewComments>;
  /** The head commit a new thread anchors to, or `undefined` when unavailable. */
  headSha(doFetch: typeof fetch): Promise<string | undefined>;
  /** Open one thread anchored at `path`:`line` on the right side of `sha`. */
  open(
    doFetch: typeof fetch,
    sha: string,
    path: string,
    line: number,
    body: string,
  ): Promise<ThreadPost>;
  /** Reply into an existing thread, identified by its root comment id. */
  reply(
    doFetch: typeof fetch,
    rootId: number,
    body: string,
  ): Promise<ThreadPost>;
  /**
   * Resolve (or unresolve) threads by root comment id, returning how many
   * succeeded and, when fewer than asked, the host's reason. Never throws —
   * resolution is the losable half of the feature.
   */
  setResolved(
    doFetch: typeof fetch,
    rootIds: readonly number[],
    resolved: boolean,
  ): Promise<ThreadResolution>;
}

/**
 * The outcome of a {@link ReviewThreads.setResolved} call: how many threads
 * changed state, and — when any did not — what the host answered, so a
 * resolution that keeps failing can be diagnosed from the report instead of
 * reading as a transient hiccup. The reason is a short host-derived string
 * (an HTTP status, or the first error the API reported), never the reviewer's
 * own text.
 */
export interface ThreadResolution {
  /** How many of the requested threads changed state. */
  done: number;
  /** Why the rest did not, when the host said; absent when all succeeded. */
  reason?: string;
}

/**
 * List the comments on the active pull/merge request. Closes over its
 * host-specific context, like {@link UpsertComment}.
 */
export type ListComments = (doFetch: typeof fetch) => Promise<HostComment[]>;

/**
 * Answers why the commit `head` must not be approved, or `undefined` to let
 * the approval go. Takes a token that can read the repository's collaborators
 * and activity, and never throws: what it cannot read holds the approval.
 */
export type PushApprovalHold = (
  token: string,
  head: string,
  doFetch: typeof fetch,
) => Promise<string | undefined>;

/**
 * A pull-request commenting integration for one CI host. Each implementation
 * (`hosts/github.ts`, `hosts/gitlab.ts`, …) resolves its context from the
 * ambient environment and returns a closure that posts (and updates) one
 * comment per reviewer.
 */
export interface ReviewHost {
  /** A short label for the host, used in skip/diagnostic messages. */
  readonly label: string;
  /** Env var the reviewer reads when `.commentToken(...)` isn't set. */
  readonly defaultTokenEnv: string;
  /**
   * Resolve the host context from the environment and return a closure that
   * upserts one comment. Returns `undefined` when the environment is missing
   * a required signal (e.g. no PR id) — commenting then skips silently.
   */
  prepare(token: string, env: EnvReader): UpsertComment | undefined;
  /**
   * Resolve the host context and return a closure that lists the PR/MR
   * comments (for the discussion feature). Optional — a host without it
   * simply cannot drive a review discussion; `undefined` from the closure
   * factory means the environment lacks a PR context, as in `prepare`.
   */
  listComments?(token: string, env: EnvReader): ListComments | undefined;
  /**
   * Resolve the host context and return its review-thread operations, or
   * `undefined` when the environment has no pull-request context — as in
   * `prepare`. Optional: a host without it keeps every finding in the summary
   * table.
   */
  reviewThreads?(token: string, env: EnvReader): ReviewThreads | undefined;
  /**
   * Answer the comment that started this run — react 👍 on it as the review
   * starts, the way Dependabot acknowledges its commands, or 😕 when the
   * review cannot run — so the maintainer sees what became of the command
   * before (or instead of) the assessment. `undefined` means this run was not
   * started by a comment, decided from the environment alone so the caller
   * resolves a token only when there is something to answer; the returned
   * function takes that token and the {@link CommandSignal}, reports whether
   * a reaction was posted, and never throws. Optional: a host that has it is
   * one whose comments can start a run, which is also what tells the Commands
   * panel to list the `review` command.
   */
  acknowledgeCommand?(
    env: EnvReader,
  ):
    | ((
      token: string,
      signal: CommandSignal,
      doFetch: typeof fetch,
    ) => Promise<boolean>)
    | undefined;
  /**
   * Decide whether the commenter who started this run may start a review —
   * the access control of a comment command, made in-process by the default
   * branch's own build rather than in the workflow file. `undefined` means
   * the run was not started by a comment, decided from the environment alone;
   * the returned function takes a token that can read the repository's
   * collaborators and never throws: an answer it cannot read refuses.
   * Optional, like {@link acknowledgeCommand}, and present on the same hosts.
   */
  authorizeCommand?(
    env: EnvReader,
  ):
    | ((token: string, doFetch: typeof fetch) => Promise<CallerVerdict>)
    | undefined;
  /**
   * Why this run must not approve the pull request: a review a push started
   * applies the command's access control to the pull request's author and to
   * everyone who pushed its branch before it approves. `undefined` means the
   * run is not such a review, decided from the environment alone. Optional,
   * and present only on hosts with a trusted push review (GitHub).
   */
  pushApprovalHold?(env: EnvReader): PushApprovalHold | undefined;
  /**
   * Re-run the pull request's own review for a comment-started run, so its
   * verdict lands on the check the pull request shows: `undefined` when the
   * run was not started for a pull request, otherwise a function answering
   * whether the host accepted the re-run, and on acceptance recording it for
   * the step that skips its own review (GitHub: `rerun=true` in the step's
   * outputs). A failure to reach the host answers `false` and the run reviews
   * the pull request itself; a failure to record an accepted re-run throws,
   * since reviewing too would post a second assessment. Optional, and present
   * only on hosts whose pull requests have such a check (GitHub).
   */
  rerunCommand?(
    env: EnvReader,
  ):
    | ((token: string, doFetch: typeof fetch) => Promise<boolean>)
    | undefined;
  /**
   * Resolve the host context and return the reactions the reviewer uses to
   * signal its progress on the pull/merge request **description**, or
   * `undefined` when the environment has no pull-request context — as in
   * `prepare`. Optional: a host whose API has no reactions on a description
   * (Azure DevOps, Bitbucket Cloud) simply does not signal progress.
   */
  reactions?(token: string, env: EnvReader): ReviewReactions | undefined;
  /**
   * Resolve the host context and return the reaction the reviewer puts on a
   * maintainer's reply — the comments it reads in a discussion — or
   * `undefined` without a pull-request context. Optional, like
   * {@link reactions}.
   */
  replyReactions?(token: string, env: EnvReader): ReplyReactions | undefined;
  /**
   * Resolve the host context and return the review decisions a reviewer set
   * to `.approve()` submits — approve, request changes, withdraw — or
   * `undefined` without a pull-request context, as in `prepare`. Optional: on
   * a host without it, `.approve()` warns and does nothing.
   */
  pullReviews?(token: string, env: EnvReader): PullReviews | undefined;
}

/**
 * How a {@link PullReviews} submission ended: `"posted"` when the host now
 * shows the token's decision — including when it already did; `"moved"` when
 * the pull request's head is no longer the commit that was reviewed, so
 * nothing was submitted; `"author"` when the pull request was opened by the
 * very account the token authenticates as and the host does not let a pull
 * request's author review it, so nothing was submitted; `"refused"` when the
 * host declined (no permission, a host error).
 */
export type PullReviewPost = "posted" | "moved" | "author" | "refused";

/**
 * The pull request's head commit and the branch it merges into, read
 * together.
 */
export interface PullHead {
  /** The head commit. */
  readonly sha: string;
  /** The base branch it merges into; empty when the host did not say. */
  readonly base: string;
}

/**
 * The review decisions a reviewer submits on a pull request as its token: an
 * approval when its review is clean, a request for changes while findings are
 * open, the withdrawal of an approval a later run no longer backs, and the
 * lifting of a request once nothing is open. Every submission is pinned to the
 * reviewed commit and made only while that commit is the head. Only the token's
 * own decisions, marked as the reviewer's, are ever read or withdrawn. Nothing
 * here throws: a decision is best-effort, and a host that refuses one must not
 * fail a review.
 */
export interface PullReviews {
  /** Approve the pull request at commit `sha`, with `body`. */
  approve(sha: string, body: string, doFetch: typeof fetch): Promise<
    PullReviewPost
  >;
  /**
   * Request changes at commit `sha`, with `body` — unless the token's latest
   * decision already requests them, or a maintainer dismissed its request on
   * this very commit.
   */
  requestChanges(sha: string, body: string, doFetch: typeof fetch): Promise<
    PullReviewPost
  >;
  /**
   * Withdraw the token's own approvals, except one on the commit `keep` when
   * it is given, with `message` as the reason. Answers how many it withdrew.
   */
  withdraw(
    message: string,
    doFetch: typeof fetch,
    keep?: string,
  ): Promise<number>;
  /**
   * Lift the token's own standing requests for changes, with `message` as the
   * reason. Answers how many it lifted.
   */
  lift(message: string, doFetch: typeof fetch): Promise<number>;
  /** The pull request's head now, or `undefined` when unreadable. */
  head(doFetch: typeof fetch): Promise<PullHead | undefined>;
  /**
   * Why an approval on a pull request into `base` could outlive its commit,
   * in the host's own words and naming the setting that fixes it, or
   * `undefined` when the host itself withdraws every approval when new
   * commits are pushed. A host that cannot tell answers a reason too. An
   * approval is only safe to give where there is none: the reviewer
   * withdraws its own on its next run, but a push whose run never reaches the
   * reviewer would leave it standing for commits no review saw.
   */
  staleApprovalRisk(
    base: string,
    doFetch: typeof fetch,
  ): Promise<string | undefined>;
}

/**
 * What the reviewer signals on a maintainer's reply: `read` (👀) once it has
 * read it, `accepted` (❤️) when the reply decided a finding — a rebuttal
 * the adjudicator accepted, or an `accept` command.
 */
export type ReplySignal = "read" | "accepted";

/**
 * React on a comment of the pull request. Idempotent and never throws, like
 * {@link ReviewReactions}.
 */
export interface ReplyReactions {
  /**
   * React with `signal` on `comment` — addressed by its id and the stream it
   * was read from, since ids are unique only within one; `true` when the
   * host now shows it.
   */
  react(
    comment: Pick<HostComment, "id" | "kind">,
    signal: ReplySignal,
    doFetch: typeof fetch,
  ): Promise<boolean>;
}

/**
 * What the reviewer answers a command comment with: `started` (👍) as the
 * review starts, `unable` (😕) when the run could not review — the pull
 * request could not be fetched, or every reviewer was skipped (no key, the
 * budget spent).
 */
export type CommandSignal = "started" | "unable";

/**
 * A state the reviewer (or a fixer) signals on the pull-request description:
 * `reviewing` while a review runs, then one verdict — `passed` (no findings),
 * `minor` (findings under the failing threshold), `failed`, or `recovered`
 * (passed where the previous run had failed) — and `fixed` once a fixer has
 * pushed a fix. Host-neutral: each host maps it onto the closest emoji its
 * reaction set has.
 */
export type ReviewSignal =
  | "reviewing"
  | "passed"
  | "minor"
  | "failed"
  | "recovered"
  | "fixed";

/**
 * Add and withdraw the token's own {@link ReviewSignal} reactions on one pull
 * request's description. Both operations are idempotent and never throw: a
 * reaction is a courtesy, and a host that refuses one must not fail a review.
 */
export interface ReviewReactions {
  /**
   * Identifies the pull request across reviewers (host, project, number), so
   * reviewers sharing an identity can agree on one verdict for it.
   */
  readonly key: string;
  /**
   * React with `signal`; `true` when the host now shows it — including when
   * it already did.
   */
  add(signal: ReviewSignal, doFetch: typeof fetch): Promise<boolean>;
  /**
   * Withdraw the token's own `signal` reaction, if it has one; `true` when
   * one was there and is gone. Must never **create** a reaction on the way: a
   * withdrawal that half-fails would otherwise leave a verdict the review
   * never reached.
   */
  remove(signal: ReviewSignal, doFetch: typeof fetch): Promise<boolean>;
}

/** The Markdown header that every PR comment opens with, identifying Zuke. */
export const HEADER = "🤖 **[Zuke](https://zuke.build) AI review**";

/**
 * Cap on pages followed when scanning for an existing comment. A safety bound so
 * a misbehaving API can't loop forever; 100 pages × 100 per page = 10k comments,
 * far beyond any real PR. (caveat: fixed cap; the marker is our own recent
 * comment, so it is found long before this on any real thread.)
 */
export const MAX_COMMENT_PAGES = 100;

/**
 * The next-page URL from an RFC-5988 `Link` header (GitHub, GitLab), or
 * `undefined` when there is no `rel="next"`. Following it lets a marker scan
 * page past the first 100 comments instead of missing an older marker and
 * posting a duplicate.
 */
export function nextLink(header: string | null): string | undefined {
  if (header === null) return undefined;
  for (const part of header.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/);
    if (match) return match[1];
  }
  return undefined;
}

/**
 * GET a collection paginated with an RFC-5988 `Link` header (GitHub, GitLab),
 * following `rel="next"` up to {@link MAX_COMMENT_PAGES} and handing every item
 * of each page's JSON array to `onItem`. `label` names the host in the error a
 * non-2xx page raises (see {@link ensureOk}) — a listing that half-succeeds must
 * not read as a short list, or a marker beyond the failed page looks absent and
 * the comment is posted twice.
 */
export async function paginateLinked(
  url: string,
  headers: Record<string, string>,
  label: string,
  doFetch: typeof fetch,
  onItem: (item: unknown) => void,
): Promise<void> {
  let next: string | undefined = url;
  for (let page = 0; next !== undefined && page < MAX_COMMENT_PAGES; page++) {
    const response = await doFetch(next, { headers });
    await ensureOk(response, label);
    const data: unknown = await response.json();
    if (Array.isArray(data)) { for (const item of data) onItem(item); }
    next = nextLink(response.headers.get("link"));
  }
}

/** Render the hidden marker (an HTML comment) used to identify a reviewer's prior comment. */
export function commentMarker(name: string): string {
  return `<!-- zuke-ai-review:${name} -->`;
}

/**
 * The reviewer name a comment body's opening marker declares, or `undefined`
 * when the body does not open with one. The inverse of {@link commentMarker},
 * for finding the **other** reviewers' comments on a pull request — the ones
 * whose decisions this reviewer may inherit. Opening the body is required
 * here for the same reason it is in {@link findOwn}; the authorship half of
 * that rule is the caller's, as it is there. The marker must also be the
 * whole first line, as the reviewer writes it: a body that runs on after the
 * closing `-->` is not a reviewer's comment, whatever it opens with.
 */
export function parseCommentMarker(body: string): string | undefined {
  const match = body.match(/^<!-- zuke-ai-review:([^\n]+?) -->(?:\r?\n|$)/);
  return match === null ? undefined : match[1];
}

/**
 * The reviewer's own prior comment carrying `marker`, or `undefined` — the one
 * authorship rule every host shares.
 *
 * The marker alone is not proof of authorship: anyone can paste it into a
 * comment, and the reviewer's token can usually edit any comment on the PR — so
 * a substring match would let an attacker plant a marker and have the reviewer
 * adopt (and trust, and overwrite) their comment. A match therefore requires
 * the marker to **open** the body — the reviewer's own comments always lead
 * with it, while a bot that merely quotes or echoes another comment prefixes
 * its own text — **and** the author to be a bot/service account the host
 * attributes as such, or the identity the token itself authenticates as
 * (`resolveSelf`, consulted only when no bot matched, so hosts that already
 * fold self-identity into {@link HostComment.bot} can omit it).
 */
export async function findOwn(
  comments: HostComment[],
  marker: string,
  resolveSelf?: () => Promise<string | undefined>,
): Promise<HostComment | undefined> {
  const matches = comments.filter((comment) => comment.body.startsWith(marker));
  const bot = matches.find((comment) => ownAuthor(comment, undefined));
  if (bot !== undefined) return bot;
  if (matches.length === 0 || resolveSelf === undefined) return undefined;
  const self = await resolveSelf();
  if (self === undefined || self === "") return undefined;
  return matches.find((comment) => ownAuthor(comment, self));
}

/**
 * Whether `comment` is the reviewer's own on the **author** side: a bot or
 * service account the host itself attributes as such, or the identity `self`
 * the token authenticates as. The marker check is the caller's half of the
 * rule — see {@link findOwn}, which combines the two.
 *
 * Kept separate because review threads need the same author test on comments
 * they locate by a different marker, and a second copy of this rule is exactly
 * the kind that drifts.
 */
export function ownAuthor(
  comment: HostComment,
  self: string | undefined,
): boolean {
  if (comment.bot) return true;
  return self !== undefined && self !== "" && comment.author === self;
}

/**
 * Fill each comment's {@link HostComment.association} from `members` — the
 * membership map a host resolved from its own API — translating a member's raw
 * value with `associationFor`.
 *
 * The `"NONE"` for an author absent from the map lives here, in one place: an
 * author the host does not list as a member has no standing, and only
 * `.trustAuthors(...)` can admit them. `members` being `undefined` is the
 * listing having failed, which leaves every association empty (fail-closed) —
 * the host's own decision, kept intact.
 */
export function withAssociations<T>(
  comments: HostComment[],
  members: ReadonlyMap<string, T> | undefined,
  associationFor: (value: T) => string,
): HostComment[] {
  if (members === undefined) return comments;
  return comments.map((comment) => {
    const value = members.get(comment.author);
    return {
      ...comment,
      association: value === undefined ? "NONE" : associationFor(value),
    };
  });
}

/** Compose the final comment body: marker + header + assessment markdown. */
export function commentBody(name: string, markdown: string): string {
  return `${commentMarker(name)}\n${HEADER}\n\n${markdown}`;
}

/**
 * Throw an {@link AiReviewError} for a non-2xx response, naming the host in the
 * message (e.g. `label` `"GitLab"` → "GitLab API error: HTTP 404"). Cancels the
 * body first so the connection is released. Shared by every host integration.
 */
export async function ensureOk(
  response: Response,
  label: string,
): Promise<void> {
  if (!response.ok) {
    await response.body?.cancel();
    throw new AiReviewError(`${label} API error: HTTP ${response.status}`);
  }
}

/**
 * GET `url` and read a string out of the JSON body at `path`, or `undefined` —
 * the shape every host's "who does this token authenticate as" probe needs.
 * Total by construction: a non-2xx (its body cancelled so the connection is
 * released), a thrown fetch, and a field that is absent or not a string all
 * answer `undefined`, because an unresolvable identity is a normal outcome —
 * GitHub's Actions token cannot call `GET /user` at all, and a Bitbucket
 * workspace token is not a user. Deliberately **not** routed through core's
 * `request`, which throws on a non-2xx: these probes must not fail a review.
 */
export async function probeString(
  url: string,
  headers: Record<string, string>,
  doFetch: typeof fetch,
  ...path: Array<string | number>
): Promise<string | undefined> {
  try {
    const response = await doFetch(url, { headers });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const value = dig(await response.json(), ...path);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The common JSON request headers for a host REST call — `accept` and
 * `content-type` of `application/json`, the `zuke-ai` user-agent — merged with
 * the host's own `auth` header(s) (a bearer `authorization`, GitLab's
 * `PRIVATE-TOKEN`, …).
 */
export function jsonHeaders(
  auth: Record<string, string>,
): Record<string, string> {
  return {
    ...auth,
    "accept": "application/json",
    "content-type": "application/json",
    "user-agent": "zuke-ai",
  };
}
