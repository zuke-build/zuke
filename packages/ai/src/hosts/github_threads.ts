// Copyright (c) 2026 the Zuke contributors
// SPDX-License-Identifier: MIT

/**
 * GitHub's review-thread operations: the file/line-anchored comment threads a
 * finding is posted into, replied to, and resolved on.
 *
 * Distinct from `./github.ts` (the single summary *issue* comment) and from
 * `./github_review.ts` (the fixer's committable suggestions), though all three
 * speak the same REST dialect. Resolution is the one operation with no REST
 * equivalent: a review comment's node id addresses the *comment*, not the
 * thread, so the thread's node id is joined in via one paged GraphQL query.
 *
 * Every write here is best-effort and total: a rejected anchor skips one
 * finding, a rate limit halts the phase, and resolution failing is survivable
 * by design — the outcome reply is the human-visible record, and the summary
 * comment lists every finding either way.
 *
 * @module
 */

import { dig } from "../json.ts";
import { githubHeaders, githubPullUrl } from "./github_api.ts";
import { type GithubContext, selfLogin, withPushAccess } from "./github.ts";
import {
  ensureOk,
  type HostComment,
  MAX_COMMENT_PAGES,
  paginateLinked,
  type ReviewComments,
  type ReviewThreads,
  type ThreadPost,
  type ThreadResolution,
} from "./types.ts";

/** The GitHub GraphQL endpoint. */
const GRAPHQL = "https://api.github.com/graphql";

/**
 * Statuses that end the whole phase rather than one comment: rate limiting,
 * a forbidden token, and server errors. Continuing would hammer an API that
 * has just asked us to stop, and the next run resumes for free because the
 * markers already posted are the ledger.
 */
function isStop(status: number): boolean {
  return status === 403 || status === 429 || status >= 500;
}

/** Classify a write response without letting it throw. */
async function outcomeOf(response: Response): Promise<ThreadPost> {
  if (response.ok) {
    await response.body?.cancel();
    return "created";
  }
  await response.body?.cancel();
  return isStop(response.status) ? "stop" : "rejected";
}

/** Map one review-comment API item into the host-neutral shape. */
function toReviewComment(item: unknown): HostComment | undefined {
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
    kind: "review",
  };
}

/**
 * Every review comment on the pull request, with the reply parentage GitHub
 * reports (`in_reply_to_id`). Paginated like every other listing, so a thread
 * beyond the first page is found rather than duplicated.
 */
export async function listReviewComments(
  context: GithubContext,
  doFetch: typeof fetch = fetch,
): Promise<ReviewComments> {
  const comments: HostComment[] = [];
  const parents = new Map<number, number>();
  const url = `${githubPullUrl(context)}/comments?per_page=100`;
  await paginateLinked(
    url,
    githubHeaders(context.token),
    "GitHub",
    doFetch,
    (item) => {
      const comment = toReviewComment(item);
      if (comment === undefined) return;
      comments.push(comment);
      const parent = dig(item, "in_reply_to_id");
      if (typeof parent === "number") parents.set(comment.id, parent);
    },
  );
  return {
    comments,
    parents,
    resolveSelf: () => selfLogin(context.token, doFetch),
  };
}

/** The pull request itself, as GitHub returns it; throws when unreadable. */
export async function readPull(
  context: GithubContext,
  doFetch: typeof fetch,
): Promise<unknown> {
  const response = await doFetch(githubPullUrl(context), {
    headers: githubHeaders(context.token),
  });
  await ensureOk(response, "GitHub");
  return await response.json();
}

/** The string at `path` in a pull request {@link readPull} returned. */
export function pullField(
  pull: unknown,
  ...path: [string, string]
): string | undefined {
  const value = dig(pull, ...path);
  return typeof value === "string" ? value : undefined;
}

/** The pull request's head commit SHA — a new thread must anchor to a commit. */
export async function headSha(
  context: GithubContext,
  doFetch: typeof fetch = fetch,
): Promise<string | undefined> {
  return pullField(await readPull(context, doFetch), "head", "sha");
}

/**
 * Open a review thread anchored to `path`:`line` on the right side of `sha`.
 * A line GitHub does not consider part of its own diff is a `422`, which is
 * `"rejected"` — that finding keeps its place in the summary table.
 */
export async function openThread(
  context: GithubContext,
  doFetch: typeof fetch,
  sha: string,
  path: string,
  line: number,
  body: string,
): Promise<ThreadPost> {
  const response = await doFetch(
    `${githubPullUrl(context)}/comments`,
    {
      method: "POST",
      headers: githubHeaders(context.token),
      body: JSON.stringify({
        body,
        commit_id: sha,
        path,
        line,
        side: "RIGHT",
      }),
    },
  );
  return await outcomeOf(response);
}

/** Reply into an existing thread, addressed by its root comment id. */
export async function replyToThread(
  context: GithubContext,
  doFetch: typeof fetch,
  rootId: number,
  body: string,
): Promise<ThreadPost> {
  const response = await doFetch(
    `${githubPullUrl(context)}/comments/${rootId}/replies`,
    {
      method: "POST",
      headers: githubHeaders(context.token),
      body: JSON.stringify({ body }),
    },
  );
  return await outcomeOf(response);
}

/** The paged query joining each thread's node id to its root comment's REST id. */
const THREAD_IDS_QUERY =
  `query($owner:String!,$repo:String!,$number:Int!,$cursor:String){
  repository(owner:$owner,name:$repo){ pullRequest(number:$number){
    reviewThreads(first:100, after:$cursor){
      nodes { id comments(first:1){ nodes { databaseId } } }
      pageInfo { hasNextPage endCursor } } } } }`;

/** What one GraphQL call came back with: its `data`, or why there is none. */
interface GraphqlResult {
  /** The `data` payload, on success. */
  data?: unknown;
  /** Why the call failed, as a short host-derived string, on failure. */
  reason?: string;
}

/** Cap on the reason text kept from a failed GraphQL call. */
const MAX_REASON_LENGTH = 200;

/**
 * A GraphQL error's message as one bounded line: GitHub's messages are prose,
 * but they are still host output headed for a report, so newlines and length
 * are both capped.
 */
function reasonOf(message: string): string {
  const flat = message.replace(/\s+/g, " ").trim();
  return flat.length > MAX_REASON_LENGTH
    ? `${flat.slice(0, MAX_REASON_LENGTH)}…`
    : flat;
}

/**
 * Post one GraphQL request, returning the `data` payload — or the reason
 * there is none. GraphQL reports errors in a **200** response carrying a
 * non-empty `errors` array, so checking `response.ok` alone would read a
 * failed mutation as a success; the first error's message is what the caller
 * gets to show, since that is where GitHub says why (a token that may not
 * resolve threads, a thread that no longer exists). Never throws: a request
 * that fails to send is a reason too.
 */
export async function graphql(
  context: GithubContext,
  doFetch: typeof fetch,
  query: string,
  variables: Record<string, unknown>,
): Promise<GraphqlResult> {
  try {
    const response = await doFetch(GRAPHQL, {
      method: "POST",
      headers: githubHeaders(context.token),
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { reason: `HTTP ${response.status}` };
    }
    const payload: unknown = await response.json();
    const errors = dig(payload, "errors");
    if (Array.isArray(errors) && errors.length > 0) {
      const message = dig(errors[0], "message");
      return {
        reason: typeof message === "string" && message !== ""
          ? reasonOf(message)
          : "GraphQL error",
      };
    }
    return { data: dig(payload, "data") };
  } catch (error) {
    return {
      reason: reasonOf(error instanceof Error ? error.message : String(error)),
    };
  }
}

/**
 * Thread node id keyed by the REST id of the thread's first comment — the join
 * REST cannot do. A review comment's own node id addresses the comment, and
 * the resolve mutation rejects it.
 */
async function threadNodeIds(
  context: GithubContext,
  doFetch: typeof fetch,
): Promise<{ ids: Map<number, string>; reason?: string }> {
  const ids = new Map<number, string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_COMMENT_PAGES; page++) {
    const { data, reason } = await graphql(
      context,
      doFetch,
      THREAD_IDS_QUERY,
      {
        owner: context.owner,
        repo: context.repo,
        number: context.pull,
        cursor,
      },
    );
    if (reason !== undefined) return { ids, reason };
    const threads = dig(data, "repository", "pullRequest", "reviewThreads");
    const nodes = dig(threads, "nodes");
    if (!Array.isArray(nodes)) return { ids };
    for (const node of nodes) {
      const nodeId = dig(node, "id");
      const rootId = dig(node, "comments", "nodes", 0, "databaseId");
      if (typeof nodeId === "string" && typeof rootId === "number") {
        ids.set(rootId, nodeId);
      }
    }
    if (dig(threads, "pageInfo", "hasNextPage") !== true) return { ids };
    const next = dig(threads, "pageInfo", "endCursor");
    if (typeof next !== "string") return { ids };
    cursor = next;
  }
  return { ids };
}

/** The resolve and unresolve mutations, keyed by the flag the caller passes. */
const MUTATIONS = {
  resolve:
    `mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread { id } } }`,
  unresolve:
    `mutation($id:ID!){ unresolveReviewThread(input:{threadId:$id}){ thread { id } } }`,
};

/**
 * Resolve (or unresolve) each thread, returning how many succeeded and, when
 * any did not, the first reason the host gave — the failed node-id join, a
 * root comment no thread claims, or the mutation's own error. Never throws:
 * resolution is cosmetic next to the outcome reply that precedes it, and a
 * token without the scope for the mutation must not fail a build — but the
 * reason travels, because a refusal that repeats on every run is a
 * configuration problem the report should name.
 */
export async function setThreadsResolved(
  context: GithubContext,
  doFetch: typeof fetch,
  rootIds: readonly number[],
  resolved: boolean,
): Promise<ThreadResolution> {
  if (rootIds.length === 0) return { done: 0 };
  const nodes = await threadNodeIds(context, doFetch);
  if (nodes.reason !== undefined) {
    return { done: 0, reason: `listing the threads: ${nodes.reason}` };
  }
  const mutation = resolved ? MUTATIONS.resolve : MUTATIONS.unresolve;
  let done = 0;
  let reason: string | undefined;
  for (const rootId of rootIds) {
    const id = nodes.ids.get(rootId);
    if (id === undefined) {
      reason ??= "no review thread starts at the comment";
      continue;
    }
    const result = await graphql(context, doFetch, mutation, { id });
    if (result.reason === undefined) done++;
    else reason ??= result.reason;
  }
  return reason === undefined ? { done } : { done, reason };
}

/** The {@link ReviewThreads} implementation for a resolved GitHub context. */
export function githubReviewThreads(context: GithubContext): ReviewThreads {
  return {
    // Replies get the same standing lookup as the summary comments: the trust
    // gate reads both streams, and a maintainer hidden behind `CONTRIBUTOR`
    // in one is hidden in the other.
    list: async (doFetch) => {
      const raw = await listReviewComments(context, doFetch);
      return {
        ...raw,
        comments: await withPushAccess(raw.comments, context, doFetch),
      };
    },
    headSha: (doFetch) => headSha(context, doFetch),
    open: (doFetch, sha, path, line, body) =>
      openThread(context, doFetch, sha, path, line, body),
    reply: (doFetch, rootId, body) =>
      replyToThread(context, doFetch, rootId, body),
    setResolved: (doFetch, rootIds, resolved) =>
      setThreadsResolved(context, doFetch, rootIds, resolved),
  };
}
