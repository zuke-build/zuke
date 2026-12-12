// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * Post the review as a GitHub pull-request comment. Runs against the REST API
 * with `pull-requests: write` and upserts a single per-reviewer comment
 * (matched by a hidden marker) so re-runs update in place.
 *
 * @module
 */

import { type GhReactionContent, GhTasks } from "@zuke/gh";
import {
  type CallerVerdict,
  commandCaller,
  mayApproveOnPush,
  mayStartReview,
  REVIEW_AUTHOR_ENV,
  REVIEW_BRANCH_ENV,
  type Standing,
} from "../callers.ts";
import { parsePullNumber, REVIEW_PR_ENV } from "../diff.ts";
import { dig } from "../json.ts";
import { GITHUB_API as API, githubHeaders } from "./github_api.ts";
import {
  githubReactions,
  githubReplyReactions,
  postReaction,
} from "./github_reactions.ts";
import { githubPullReviews } from "./github_pull_reviews.ts";
import { rerunGithubReview } from "./github_rerun.ts";
import { githubReviewThreads } from "./github_threads.ts";
import {
  type CommandSignal,
  commentBody,
  commentMarker,
  type CommentMode,
  ensureOk,
  type EnvReader,
  findOwn,
  type HostComment,
  paginateLinked,
  probeString,
  readEnv,
  type ReviewHost,
} from "./types.ts";

/** Everything needed to comment on a pull request. */
export interface GithubContext {
  /** A token with `pull-requests: write` (the Actions `GITHUB_TOKEN`). */
  token: string;
  /** The repository owner (`owner` in `owner/repo`). */
  owner: string;
  /** The repository name (`repo` in `owner/repo`). */
  repo: string;
  /** The pull-request number to comment on. */
  pull: number;
}

/**
 * The env var the generated command job sets to the id of the comment that
 * started the run, for the reviewer to acknowledge before it starts.
 */
export const REVIEW_COMMENT_ENV = "ZUKE_REVIEW_COMMENT";

/** The GitHub reaction content for each {@link CommandSignal}. */
const COMMAND_CONTENT: Record<CommandSignal, GhReactionContent> = {
  started: "+1",
  unable: "confused",
};

/**
 * React on the comment {@link REVIEW_COMMENT_ENV} names — 👍 the command was
 * accepted and the review is starting, 😕 it cannot run. `false` when the run
 * was not comment-started, the id is not a number, the repository is unknown,
 * or GitHub refuses — best-effort, like every post the review makes. The id is
 * checked against digits before it is put in a URL.
 */
export function acknowledgeGithubCommand(
  env: EnvReader,
):
  | ((
    token: string,
    signal: CommandSignal,
    doFetch: typeof fetch,
  ) => Promise<boolean>)
  | undefined {
  const id = env(REVIEW_COMMENT_ENV);
  if (id === undefined || id === "") return undefined;
  const repo = env("GITHUB_REPOSITORY");
  return async (token, signal, doFetch) => {
    if (!/^[1-9]\d{0,15}$/.test(id) || repo === undefined || token === "") {
      return false;
    }
    const reaction = await postReaction(
      { slug: repo, token },
      (s) => s.issueComment(Number(id)),
      COMMAND_CONTENT[signal],
      doFetch,
    );
    return reaction !== undefined;
  };
}

/**
 * Whether the commenter who started this run may start a review — see
 * `callers.ts`. Asks GitHub's collaborators API through `GhTasks`, with the
 * token given; `undefined` when the run was not started by a comment.
 */
export function authorizeGithubCommand(
  env: EnvReader,
):
  | ((token: string, doFetch: typeof fetch) => Promise<CallerVerdict>)
  | undefined {
  const id = env(REVIEW_COMMENT_ENV);
  if (id === undefined || id === "") return undefined;
  const caller = commandCaller(env);
  return (token, doFetch) =>
    mayStartReview(caller, collaboratorLookup(env, token, doFetch));
}

/**
 * Why this run must not approve the pull request, for a trusted push review —
 * see {@link mayApproveOnPush}; `undefined` on any other run, decided from the
 * environment alone.
 */
export function githubPushApprovalHold(
  env: EnvReader,
):
  | ((
    token: string,
    head: string,
    doFetch: typeof fetch,
  ) => Promise<string | undefined>)
  | undefined {
  const author = env(REVIEW_AUTHOR_ENV);
  if (author === undefined) return undefined;
  return (token, head, doFetch) =>
    mayApproveOnPush(
      author,
      () => branchPushers(env, token, head, doFetch),
      commandCaller(env),
      collaboratorLookup(env, token, doFetch),
    );
}

/**
 * The login behind every push to the branch {@link REVIEW_BRANCH_ENV} names,
 * from the repository's activity log, `""` for a push with no account. Throws
 * when the log does not show the push of `head`, so a push it is missing is
 * never taken for an admitted one.
 */
async function branchPushers(
  env: EnvReader,
  token: string,
  head: string,
  doFetch: typeof fetch,
): Promise<string[]> {
  const repo = env("GITHUB_REPOSITORY") ?? "";
  const ref = `refs/heads/${env(REVIEW_BRANCH_ENV) ?? ""}`;
  const pushers: string[] = [];
  let shown = false;
  await paginateLinked(
    `${API}/repos/${repo}/activity?ref=${encodeURIComponent(ref)}&per_page=100`,
    githubHeaders(token),
    "GitHub",
    doFetch,
    (entry) => {
      const login = dig(entry, "actor", "login");
      pushers.push(typeof login === "string" ? login : "");
      shown ||= dig(entry, "after") === head;
    },
  );
  if (!shown) throw new Error("the head's push is not in the activity log");
  return pushers;
}

/** Asks the collaborators API, with `token`, what a login may do here. */
function collaboratorLookup(
  env: EnvReader,
  token: string,
  doFetch: typeof fetch,
): (login: string) => Promise<Standing> {
  const repo = env("GITHUB_REPOSITORY") ?? "";
  return (login) =>
    GhTasks.collaboratorPermission((s) =>
      s.repo(repo).token(token).fetch(doFetch).login(login)
    );
}

/** Parse a `refs/pull/<n>/merge` ref into its pull-request number. */
function pullFromRef(ref: string | undefined): number | undefined {
  const match = (ref ?? "").match(/^refs\/pull\/(\d+)\/merge$/);
  return match ? Number(match[1]) : undefined;
}

/**
 * The pull request this run is about: `ZUKE_REVIEW_PR` when set (a run whose
 * checkout is not the pull request — the comment-triggered review job, where
 * `GITHUB_REF` is the default branch), otherwise the `refs/pull/<n>/merge` ref
 * a `pull_request` event checks out.
 */
function pullFromEnv(env: EnvReader): number | undefined {
  const explicit = env(REVIEW_PR_ENV);
  if (explicit !== undefined && explicit !== "") {
    return parsePullNumber(explicit);
  }
  return pullFromRef(env("GITHUB_REF"));
}

/**
 * Resolve the GitHub context from the ambient environment and a token. Returns
 * `undefined` when any piece is missing — commenting is best-effort, so a local
 * run without a PR simply skips it.
 */
export function resolveGithubContext(
  token: string,
  env: EnvReader = readEnv,
): GithubContext | undefined {
  if (token === "") return undefined;
  const repo = env("GITHUB_REPOSITORY"); // "owner/repo"
  if (repo === undefined) return undefined;
  const slash = repo.indexOf("/");
  if (slash <= 0 || slash === repo.length - 1) return undefined;
  const pull = pullFromEnv(env);
  if (pull === undefined) return undefined;
  return {
    token,
    owner: repo.slice(0, slash),
    repo: repo.slice(slash + 1),
    pull,
  };
}

/** Map one GitHub comment API item into the host-neutral {@link HostComment}. */
function toHostComment(item: unknown): HostComment | undefined {
  const id = dig(item, "id");
  const body = dig(item, "body");
  if (typeof id !== "number" || typeof body !== "string") return undefined;
  const login = dig(item, "user", "login");
  const type = dig(item, "user", "type");
  const association = dig(item, "author_association");
  return {
    id,
    body,
    author: typeof login === "string" ? login : "",
    association: typeof association === "string" ? association : "",
    bot: type === "Bot",
  };
}

/**
 * List every comment on the pull request, following `Link` pagination (see
 * {@link paginateLinked}). The author login, `author_association`, and bot flag
 * come from the API's own metadata, so the discussion layer's trust decisions
 * are grounded in what GitHub asserts — never in the comment text.
 */
export async function listPrComments(
  context: GithubContext,
  doFetch: typeof fetch = fetch,
): Promise<HostComment[]> {
  const comments: HostComment[] = [];
  const url =
    `${API}/repos/${context.owner}/${context.repo}/issues/${context.pull}/comments?per_page=100`;
  await paginateLinked(
    url,
    githubHeaders(context.token),
    "GitHub",
    doFetch,
    (item) => {
      const comment = toHostComment(item);
      if (comment !== undefined) comments.push(comment);
    },
  );
  return comments;
}

/**
 * The `author_association` values GitHub gives an author it already counts as
 * the repository's own — no lookup is needed to trust these.
 */
const STANDING = ["OWNER", "MEMBER", "COLLABORATOR"];

/** The collaborator permissions that amount to push access. */
const PUSH_PERMISSIONS = ["admin", "maintain", "write"];

/**
 * Fill in the standing `author_association` hides.
 *
 * GitHub reports an organisation member whose membership is private as
 * `CONTRIBUTOR` to a token that cannot see the membership — the Actions token
 * in particular — so a trust gate keyed on that field alone dropped this very
 * repository's maintainers' replies without a trace. The collaborators API
 * answers the question the gate actually asks, whether the author can push,
 * and it answers it for the Actions token too. Every distinct human author the
 * listing does not already count as the repository's own is looked up once;
 * one with push access is given `COLLABORATOR`, the association GitHub uses
 * for exactly that standing, and everyone else keeps what the listing said. A
 * lookup that fails leaves the association as reported: no standing is
 * invented, and a token that cannot ask reads exactly as before.
 */
export async function withPushAccess(
  comments: HostComment[],
  context: GithubContext,
  doFetch: typeof fetch,
): Promise<HostComment[]> {
  const logins = new Set<string>();
  for (const comment of comments) {
    if (comment.bot || comment.author === "") continue;
    if (STANDING.includes(comment.association)) continue;
    logins.add(comment.author);
  }
  const push = new Set<string>();
  for (const login of logins) {
    const permission = await probeString(
      `${API}/repos/${context.owner}/${context.repo}/collaborators/` +
        `${encodeURIComponent(login)}/permission`,
      githubHeaders(context.token),
      doFetch,
      "permission",
    );
    if (permission !== undefined && PUSH_PERMISSIONS.includes(permission)) {
      push.add(login);
    }
  }
  return comments.map((comment) =>
    push.has(comment.author)
      ? { ...comment, association: "COLLABORATOR" }
      : comment
  );
}

/**
 * The login the `token` authenticates as (`GET /user`), or `undefined` when the
 * endpoint is unavailable — an Actions installation token cannot call it, but
 * its comments are authored by a bot account, which the caller checks first.
 */
export function selfLogin(
  token: string,
  doFetch: typeof fetch,
): Promise<string | undefined> {
  return probeString(`${API}/user`, githubHeaders(token), doFetch, "login");
}

/**
 * The id of the reviewer's own prior comment carrying `marker`, or `undefined`.
 * The authorship rule is the shared {@link findOwn} one: marker at the start of
 * the body **and** a bot author (the Actions token's comments) or the login the
 * token authenticates as (a PAT run) — resolved only when needed.
 */
async function findOwnComment(
  context: GithubContext,
  marker: string,
  doFetch: typeof fetch,
): Promise<number | undefined> {
  const own = await findOwn(
    await listPrComments(context, doFetch),
    marker,
    () => selfLogin(context.token, doFetch),
  );
  return own?.id;
}

/**
 * Post the per-reviewer comment on the pull request. In `"update"` mode
 * (default), patch the existing comment if present — matched by the hidden
 * `name` marker **and** verified as the reviewer's own, see
 * {@link findOwnComment} — otherwise create it. In `"append"` mode, always
 * create a new comment, leaving earlier assessments on the thread as history.
 */
export async function upsertPrComment(
  context: GithubContext,
  name: string,
  markdown: string,
  doFetch: typeof fetch = fetch,
  mode: CommentMode = "update",
): Promise<void> {
  const marker = commentMarker(name);
  const body = commentBody(name, markdown);
  const repo = `${API}/repos/${context.owner}/${context.repo}`;
  const existing = mode === "append"
    ? undefined
    : await findOwnComment(context, marker, doFetch);
  const url = existing === undefined
    ? `${repo}/issues/${context.pull}/comments`
    : `${repo}/issues/comments/${existing}`;
  const response = await doFetch(url, {
    method: existing === undefined ? "POST" : "PATCH",
    headers: githubHeaders(context.token),
    body: JSON.stringify({ body }),
  });
  await ensureOk(response, "GitHub");
}

/** The GitHub Actions implementation of {@link ReviewHost}. */
export const githubHost: ReviewHost = {
  label: "GitHub",
  defaultTokenEnv: "GITHUB_TOKEN",
  prepare(token, env) {
    const context = resolveGithubContext(token, env);
    if (context === undefined) return undefined;
    return (name, markdown, doFetch, mode) =>
      upsertPrComment(context, name, markdown, doFetch, mode);
  },
  listComments(token, env) {
    const context = resolveGithubContext(token, env);
    if (context === undefined) return undefined;
    return async (doFetch) =>
      withPushAccess(await listPrComments(context, doFetch), context, doFetch);
  },
  reviewThreads(token, env) {
    const context = resolveGithubContext(token, env);
    if (context === undefined) return undefined;
    return githubReviewThreads(context);
  },
  acknowledgeCommand: acknowledgeGithubCommand,
  authorizeCommand: authorizeGithubCommand,
  pushApprovalHold: githubPushApprovalHold,
  rerunCommand: rerunGithubReview,
  reactions(token, env) {
    const context = resolveGithubContext(token, env);
    if (context === undefined) return undefined;
    return githubReactions(context);
  },
  replyReactions(token, env) {
    const context = resolveGithubContext(token, env);
    if (context === undefined) return undefined;
    return githubReplyReactions(context);
  },
  pullReviews(token, env) {
    const context = resolveGithubContext(token, env);
    if (context === undefined) return undefined;
    return githubPullReviews(context);
  },
};
